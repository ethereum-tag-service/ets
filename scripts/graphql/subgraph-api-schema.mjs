/**
 * Builds the query API schema graph-node serves for a subgraph, from the
 * subgraph's own `schema.graphql`.
 *
 * graph-node does not query the entity schema as written: it generates root
 * `Query` fields, `<Entity>_filter` inputs, `<Entity>_orderBy` enums, list
 * field arguments, fulltext fields and `_meta`. No maintained JavaScript
 * package produces that schema offline (graph-cli does not; graph-client
 * introspects a live endpoint), so this module implements the generation
 * rules of graph-node's `graph/src/schema/api.rs` that the ETS schema uses:
 *
 * - `@entity` object types and interfaces each get a single field
 *   (`tag(id: ID!)`) and a collection field (`tags(skip, first, orderBy,
 *   orderDirection, where)`), plus `block` and `subgraphError` on both.
 *   The collection name is the type name pluralised and lower-camel-cased;
 *   when the plural equals the singular it gets the suffix `_collection`.
 * - Every list field whose item type is an entity takes `skip`, `first`,
 *   `orderBy`, `orderDirection` and `where`.
 * - `<Entity>_filter` has, per field, the operator suffixes graph-node
 *   defines for its type (scalar, enum, list, entity reference, derived),
 *   the nested `<field>_` filter for entity references, `_change_block`,
 *   `and` and `or`.
 * - `<Entity>_orderBy` lists every field, plus `<field>__<child>` for each
 *   scalar child of a single (non-list) entity reference.
 * - `_Schema_ @fulltext(...)` directives become fulltext query fields.
 *
 * Limits, stated so a reader knows what this check does not prove:
 * - Subgraph features the ETS schema does not use (`@aggregation`,
 *   timeseries entities, `Int8`/`Timestamp`-specific behaviour beyond their
 *   filters) are not generated; a schema that uses them makes this module
 *   throw rather than validate against a guessed schema.
 * - Pluralisation follows the Rails/Inflector rules graph-node uses for
 *   common English endings; an irregular entity name may pluralise
 *   differently from graph-node. That makes the check fail on a valid
 *   query (loudly), never pass an invalid one.
 * - Server-side limits (`first` at most 1000, `skip` at most 5000, query
 *   complexity) are not schema rules and are not checked.
 */

import { Kind, buildSchema, parse, print } from "graphql";

const SUBGRAPH_SCALARS = ["BigDecimal", "BigInt", "Bytes", "Int8", "Timestamp"];

const ORDERED = ["", "not", "gt", "lt", "gte", "lte", "in", "not_in"];
const SCALAR_FILTER_OPS = {
  BigDecimal: ORDERED,
  BigInt: ORDERED,
  Int: ORDERED,
  Int8: ORDERED,
  Timestamp: ORDERED,
  ID: ORDERED,
  Boolean: ["", "not", "in", "not_in"],
  Bytes: [...ORDERED, "contains", "not_contains"],
  String: [
    ...ORDERED,
    "contains",
    "contains_nocase",
    "not_contains",
    "not_contains_nocase",
    "starts_with",
    "starts_with_nocase",
    "not_starts_with",
    "not_starts_with_nocase",
    "ends_with",
    "ends_with_nocase",
    "not_ends_with",
    "not_ends_with_nocase",
  ],
};
const ENUM_FILTER_OPS = ["", "not", "in", "not_in"];
const LIST_FILTER_OPS = ["", "not", "contains", "contains_nocase", "not_contains", "not_contains_nocase"];

const COLLECTION_ARGS = (type) =>
  `skip: Int = 0, first: Int = 100, orderBy: ${type}_orderBy, orderDirection: OrderDirection, where: ${type}_filter`;
const BLOCK_ARGS = "block: Block_height, subgraphError: _SubgraphErrorPolicy_! = deny";

const PREAMBLE = `
${SUBGRAPH_SCALARS.map((s) => `scalar ${s}`).join("\n")}
enum OrderDirection { asc desc }
enum _SubgraphErrorPolicy_ { allow deny }
input Block_height { hash: Bytes number: Int number_gte: Int }
input BlockChangedFilter { number_gte: Int! }
type _Block_ { hash: Bytes number: Int! timestamp: Int parentHash: Bytes }
type _Meta_ { block: _Block_! deployment: String! hasIndexingErrors: Boolean! }
`;

/** Rails/Inflector plural rules for the last word, most specific first, as graph-node applies them. */
const PLURAL_RULES = [
  [/^(m|l)ouse$/i, "$1ice"],
  [/(matr|vert|ind)(?:ix|ex)$/i, "$1ices"],
  [/(x|ch|ss|sh)$/i, "$1es"],
  [/([^aeiouy]|qu)y$/i, "$1ies"],
  [/(hive)$/i, "$1s"],
  [/(?:([^f])fe|([lr])f)$/i, "$1$2ves"],
  [/sis$/i, "ses"],
  [/([ti])um$/i, "$1a"],
  [/(buffal|tomat)o$/i, "$1oes"],
  [/(bu)s$/i, "$1ses"],
  [/(alias|status)$/i, "$1es"],
  [/(octop|vir)us$/i, "$1i"],
  [/(ax|test)is$/i, "$1es"],
  [/s$/i, "s"],
  [/$/, "s"],
];

function pluralize(name) {
  for (const [pattern, replacement] of PLURAL_RULES) {
    if (pattern.test(name)) return name.replace(pattern, replacement);
  }
  return name;
}

/** heck-style lowerCamelCase: `ETSTargetCoreChange` -> `etsTargetCoreChange`, `TagCoinHolder` -> `tagCoinHolder`. */
function lowerCamel(name) {
  const words = name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) ?? [name];
  return words.map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase())).join("");
}

function unwrap(typeNode) {
  let node = typeNode;
  let list = false;
  while (node.kind !== Kind.NAMED_TYPE) {
    if (node.kind === Kind.LIST_TYPE) list = true;
    node = node.type;
  }
  return { base: node.name.value, list };
}

const hasDirective = (node, name) => (node.directives ?? []).some((d) => d.name.value === name);

function argValue(directive, name) {
  return directive.arguments?.find((a) => a.name.value === name)?.value;
}

/** Field definition as the API schema prints it: entity list fields gain collection arguments; only @deprecated is kept. */
function apiField(field, entities) {
  const { base, list } = unwrap(field.type);
  const args = list && entities.has(base) ? `(${COLLECTION_ARGS(base)})` : "";
  const deprecated = (field.directives ?? []).filter((d) => d.name.value === "deprecated").map(print);
  return `  ${field.name.value}${args}: ${print(field.type)}${deprecated.length ? ` ${deprecated.join(" ")}` : ""}`;
}

function filterInput(typeName, fields, entities, enums) {
  const lines = [];
  const add = (field, ops, type) => {
    for (const op of ops) {
      const name = op ? `${field}_${op}` : field;
      const opType = op === "in" || op === "not_in" ? `[${type}!]` : type;
      lines.push(`  ${name}: ${opType}`);
    }
  };
  for (const field of fields) {
    const name = field.name.value;
    const { base, list } = unwrap(field.type);
    if (entities.has(base)) {
      if (hasDirective(field, "derivedFrom")) {
        lines.push(`  ${name}_: ${base}_filter`);
        continue;
      }
      if (list) {
        for (const op of LIST_FILTER_OPS) lines.push(`  ${op ? `${name}_${op}` : name}: [String!]`);
      } else {
        add(name, SCALAR_FILTER_OPS.String, "String");
      }
      lines.push(`  ${name}_: ${base}_filter`);
    } else if (list) {
      for (const op of LIST_FILTER_OPS) lines.push(`  ${op ? `${name}_${op}` : name}: [${base}!]`);
    } else if (enums.has(base)) {
      add(name, ENUM_FILTER_OPS, base);
    } else {
      const ops = SCALAR_FILTER_OPS[base];
      if (!ops) throw new Error(`subgraph-api-schema: no filter rules for scalar ${base} (${typeName}.${name})`);
      add(name, ops, base);
    }
  }
  lines.push("  _change_block: BlockChangedFilter", `  and: [${typeName}_filter]`, `  or: [${typeName}_filter]`);
  return `input ${typeName}_filter {\n${lines.join("\n")}\n}`;
}

function orderByEnum(typeName, fields, entities, entityFields) {
  const values = [];
  for (const field of fields) {
    const name = field.name.value;
    values.push(name);
    const { base, list } = unwrap(field.type);
    if (list || !entities.has(base)) continue;
    for (const child of entityFields.get(base)) {
      const c = unwrap(child.type);
      if (!c.list && !entities.has(c.base)) values.push(`${name}__${child.name.value}`);
    }
  }
  return `enum ${typeName}_orderBy {\n${values.map((v) => `  ${v}`).join("\n")}\n}`;
}

/**
 * The API schema graph-node serves for `sdl` (a subgraph `schema.graphql`),
 * as SDL text. Throws on subgraph features this module does not generate.
 */
export function subgraphApiSdl(sdl) {
  const doc = parse(sdl);
  const enums = new Map();
  const entityDefs = [];
  const fulltexts = [];
  for (const def of doc.definitions) {
    if (def.kind === Kind.ENUM_TYPE_DEFINITION) enums.set(def.name.value, def);
    else if (def.kind === Kind.OBJECT_TYPE_DEFINITION && def.name.value === "_Schema_") {
      for (const d of def.directives ?? []) if (d.name.value === "fulltext") fulltexts.push(d);
    } else if (def.kind === Kind.OBJECT_TYPE_DEFINITION || def.kind === Kind.INTERFACE_TYPE_DEFINITION) {
      if (hasDirective(def, "aggregation")) {
        throw new Error(`subgraph-api-schema: @aggregation (${def.name.value}) is not generated; extend this module`);
      }
      const entity = def.directives?.find((d) => d.name.value === "entity");
      if (entity && argValue(entity, "timeseries")?.value === true) {
        throw new Error(
          `subgraph-api-schema: timeseries entity ${def.name.value} is not generated; extend this module`,
        );
      }
      if (def.kind === Kind.OBJECT_TYPE_DEFINITION && !entity) {
        throw new Error(`subgraph-api-schema: object type ${def.name.value} has no @entity`);
      }
      entityDefs.push(def);
    } else {
      throw new Error(`subgraph-api-schema: unsupported definition kind ${def.kind}`);
    }
  }

  const entities = new Set(entityDefs.map((d) => d.name.value));
  const entityFields = new Map(entityDefs.map((d) => [d.name.value, d.fields ?? []]));
  const out = [PREAMBLE];

  for (const def of enums.values()) {
    out.push(
      `enum ${def.name.value} {\n${def.values.map((v) => `  ${print({ ...v, description: undefined })}`).join("\n")}\n}`,
    );
  }

  const queryFields = [];
  for (const def of entityDefs) {
    const name = def.name.value;
    const fields = def.fields ?? [];
    const keyword = def.kind === Kind.INTERFACE_TYPE_DEFINITION ? "interface" : "type";
    const implementsClause = def.interfaces?.length
      ? ` implements ${def.interfaces.map((i) => i.name.value).join(" & ")}`
      : "";
    out.push(`${keyword} ${name}${implementsClause} {\n${fields.map((f) => apiField(f, entities)).join("\n")}\n}`);
    out.push(filterInput(name, fields, entities, enums));
    out.push(orderByEnum(name, fields, entities, entityFields));

    const singular = lowerCamel(name);
    let plural = lowerCamel(pluralize(name));
    if (plural === singular) plural = `${singular}_collection`;
    queryFields.push(`  ${singular}(id: ID!, ${BLOCK_ARGS}): ${name}`);
    queryFields.push(`  ${plural}(${COLLECTION_ARGS(name)}, ${BLOCK_ARGS}): [${name}!]!`);
  }

  for (const directive of fulltexts) {
    const fieldName = argValue(directive, "name")?.value;
    const include = argValue(directive, "include");
    const entityName = include?.values?.[0]?.fields?.find((f) => f.name.value === "entity")?.value?.value;
    if (!fieldName || !entities.has(entityName)) {
      throw new Error(`subgraph-api-schema: cannot read @fulltext ${print(directive)}`);
    }
    queryFields.push(
      `  ${fieldName}(text: String!, first: Int = 100, skip: Int = 0, block: Block_height, where: ${entityName}_filter, subgraphError: _SubgraphErrorPolicy_! = deny): [${entityName}!]!`,
    );
  }
  queryFields.push("  _meta(block: Block_height): _Meta_");
  out.push(`type Query {\n${queryFields.join("\n")}\n}`);
  return out.join("\n\n");
}

/** The API schema for `sdl`, built and checked by graphql-js. */
export function buildSubgraphApiSchema(sdl) {
  return buildSchema(subgraphApiSdl(sdl));
}
