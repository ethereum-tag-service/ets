/**
 * Query limits, checked before anything is sent upstream. The document is
 * parsed with the `graphql` package; there is no local schema, so field and
 * argument validation is left to the subgraph.
 *
 * Every limit is counted with fragments expanded, so a fragment spread many
 * times counts every time. The walk stops as soon as the field limit is
 * passed, which bounds its cost.
 *
 * Only what was checked goes upstream: the selected operation and the
 * fragments it uses, printed. Other operations and unused fragments in the
 * document are dropped, and the printed text is also the cache key.
 */

import {
  type DefinitionNode,
  type FragmentDefinitionNode,
  GraphQLError,
  Kind,
  type OperationDefinitionNode,
  type SelectionSetNode,
  parse,
  print,
} from "graphql";
import { EndpointError } from "./http.js";
import { byteLength } from "./request.js";

/** @internal */
export const LIMITS = {
  /** Query text, in bytes. */
  queryBytes: 16 * 1024,
  /** Lexical tokens, passed to `parse` as `maxTokens`. */
  tokens: 2000,
  /** Nested field depth of data fields. */
  depth: 10,
  /** Nested field depth under `__schema` or `__type`. The standard introspection query is 15. */
  introspectionDepth: 16,
  /** Fields selected, fragments expanded. The standard introspection query is 220. */
  fields: 300,
  /** Aliased fields, fragments expanded. */
  aliases: 20,
} as const;

const INTROSPECTION_ROOTS = new Set(["__schema", "__type"]);

interface CheckedQuery {
  /** The selected operation and the fragments it uses, printed: what is sent upstream. */
  forwardQuery: string;
}

function badRequest(message: string, details: Record<string, number> = {}): EndpointError {
  return new EndpointError("bad_request", message, null, details);
}

function parseQuery(query: string) {
  if (byteLength(query) > LIMITS.queryBytes) {
    throw new EndpointError("query_too_large", `The query is over ${LIMITS.queryBytes / 1024} KB.`);
  }
  try {
    return parse(query, { maxTokens: LIMITS.tokens });
  } catch (error) {
    // graphql-js words this "Document contains more that N tokens. Parsing aborted."
    if (error instanceof GraphQLError && error.message.includes("Parsing aborted")) {
      throw new EndpointError("query_too_large", `The query is over ${LIMITS.tokens} tokens.`);
    }
    // The parser's message quotes the input, so only its position is returned.
    const location = error instanceof GraphQLError ? error.locations?.[0] : undefined;
    throw badRequest("Syntax error.", location ? { line: location.line, column: location.column } : {});
  }
}

function selectOperation(
  definitions: readonly DefinitionNode[],
  operationName: string | null,
): OperationDefinitionNode {
  const operations: OperationDefinitionNode[] = [];
  for (const definition of definitions) {
    if (definition.kind === Kind.OPERATION_DEFINITION) operations.push(definition);
    else if (definition.kind !== Kind.FRAGMENT_DEFINITION) {
      throw badRequest("The document may contain only operations and fragments.");
    }
  }
  if (operations.some((operation) => operation.operation !== "query")) {
    throw new EndpointError("operation_not_allowed", "Only query operations are accepted.");
  }
  if (operationName !== null) {
    const named = operations.find((operation) => operation.name?.value === operationName);
    if (!named) throw badRequest("Unknown operationName.");
    return named;
  }
  if (operations.length !== 1) {
    throw badRequest("operationName is required when the document has more than one operation.");
  }
  return operations[0];
}

function fragmentMap(definitions: readonly DefinitionNode[]): Map<string, FragmentDefinitionNode> {
  const fragments = new Map<string, FragmentDefinitionNode>();
  for (const definition of definitions) {
    if (definition.kind !== Kind.FRAGMENT_DEFINITION) continue;
    if (fragments.has(definition.name.value)) throw badRequest("Duplicate fragment name.");
    fragments.set(definition.name.value, definition);
  }
  return fragments;
}

interface Walk {
  fragments: Map<string, FragmentDefinitionNode>;
  /** Fragments being expanded on the current path, so a cycle is caught before it recurses. */
  active: Set<string>;
  /** Every fragment the operation reaches; these are forwarded. */
  used: Set<string>;
  fields: number;
  aliases: number;
}

/**
 * Walks `selectionSet` with fragments expanded. `depth` is the number of
 * fields above it; `introspection` is true under a root `__schema` or `__type`.
 */
function walk(selectionSet: SelectionSetNode, depth: number, introspection: boolean, state: Walk): void {
  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.FIELD) {
      state.fields += 1;
      if (state.fields > LIMITS.fields) {
        throw new EndpointError("too_many_fields", `The query selects more than ${LIMITS.fields} fields.`);
      }
      if (selection.alias) {
        state.aliases += 1;
        if (state.aliases > LIMITS.aliases) {
          throw new EndpointError("too_many_aliases", `The query has more than ${LIMITS.aliases} aliases.`);
        }
      }
      const fieldDepth = depth + 1;
      const inIntrospection = introspection || (depth === 0 && INTROSPECTION_ROOTS.has(selection.name.value));
      const limit = inIntrospection ? LIMITS.introspectionDepth : LIMITS.depth;
      if (fieldDepth > limit) {
        throw new EndpointError("query_too_deep", `The query is nested more than ${limit} fields deep.`);
      }
      if (selection.selectionSet) walk(selection.selectionSet, fieldDepth, inIntrospection, state);
    } else if (selection.kind === Kind.INLINE_FRAGMENT) {
      walk(selection.selectionSet, depth, introspection, state);
    } else {
      const name = selection.name.value;
      const fragment = state.fragments.get(name);
      if (!fragment) throw badRequest("Undefined fragment.");
      if (state.active.has(name)) throw badRequest("Fragment cycle.");
      state.used.add(name);
      state.active.add(name);
      walk(fragment.selectionSet, depth, introspection, state);
      state.active.delete(name);
    }
  }
}

/** Parses `query`, applies every limit, and returns the text to forward; throws `EndpointError` on the first limit passed. */
export function checkQuery(query: string, operationName: string | null): CheckedQuery {
  const { definitions } = parseQuery(query);
  const operation = selectOperation(definitions, operationName);
  const state: Walk = {
    fragments: fragmentMap(definitions),
    active: new Set(),
    used: new Set(),
    fields: 0,
    aliases: 0,
  };
  walk(operation.selectionSet, 0, false, state);
  const forwarded = definitions.filter(
    (definition) =>
      definition === operation ||
      (definition.kind === Kind.FRAGMENT_DEFINITION && state.used.has(definition.name.value)),
  );
  return { forwardQuery: print({ kind: Kind.DOCUMENT, definitions: forwarded }) };
}
