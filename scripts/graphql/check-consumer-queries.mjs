#!/usr/bin/env node
/**
 * Validates every GraphQL document the repository sends to the ETS subgraph
 * against the API schema graph-node generates from
 * `apps/data-api/schema.graphql`. A schema change that removes a field, an
 * argument, a filter or an enum value a consumer still uses fails here, with
 * the consumer file and line.
 *
 *   node scripts/graphql/check-consumer-queries.mjs [--schema <file>] [--list]
 *
 * `--schema` validates against another subgraph schema (for example a
 * proposed one); `--list` prints every document found.
 *
 * Extraction. Most documents in this repository are untagged template
 * literals composed from constants and helper functions
 * (`${RECORD_SELECTION}`, `${rankWindows("...ObsFields")}`), which a
 * tag-based extractor such as graphql-tag-pluck misses or truncates. So every
 * tracked .ts/.tsx/.js/.mjs/.cjs file is parsed with the TypeScript compiler
 * and each string or template literal is evaluated:
 * - literal text, numbers, `+`, and both branches of `a ? b : c`;
 * - identifiers bound to a `const` in scope, or imported from another
 *   repository module (resolved with that file's tsconfig, so `@/lib/...`
 *   and workspace packages resolve);
 * - calls of a repository function whose arguments evaluate statically: the
 *   module is loaded (transpiled by TypeScript) and the function is called.
 * A literal whose text starts a GraphQL operation or fragment is a document.
 *
 * A runtime value in a value position (`first: ${count}`,
 * `id_gt: "${lastId}"`, `id_in: [${ids}]`) is replaced by a placeholder that
 * must parse as a value (prepareDocument), and only errors located on that
 * placeholder are ignored: field names, filter names and enum literals
 * around it are still checked. A runtime field name or filter key is not a
 * value and is treated like any other runtime part. Any other runtime
 * part fails the check unless the document's builder is in BUILDERS (an
 * exported function called with listed arguments) or NOT_EXTRACTABLE (with
 * the reason). `.graphql`/`.gql` files holding operations are validated as
 * they are. Test files are skipped: they send documents to stubbed fetches.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Kind, NoUnusedFragmentsRule, Source, parse, specifiedRules, validate, visit } from "graphql";
import ts from "typescript";
import { HIDDEN_EXPORT, ROOT, registerRepoLoader, resolveRepoModule, unwrapExpression } from "./repo-module-loader.mjs";
import { buildSubgraphApiSchema } from "./subgraph-api-schema.mjs";

const SELF = relative(ROOT, fileURLToPath(import.meta.url));
const DEFAULT_SCHEMA = "apps/data-api/schema.graphql";

/** Paths whose GraphQL documents are not ETS subgraph reads. */
const EXCLUDED = [
  {
    test: (path) => /(?:^|\/)__tests__\/|\.(?:test|spec)\.[cm]?[jt]sx?$|\/tests\/helpers\//.test(path),
    label: "test files (*.test.*, *.spec.*, __tests__/, tests/helpers/)",
    reason: "they send documents to stubbed fetches, not to a subgraph",
  },
  { test: (path) => path.startsWith("scripts/graphql/"), label: "scripts/graphql/", reason: "this checker" },
];

/** Exported functions that build documents from their arguments, called with each argument list to validate their output. */
const BUILDERS = [
  {
    file: "apps/explorer/lib/plain/sitemap.ts",
    name: "sitemapQuery",
    args: [[["records", "targets", "tags", "channels", "users"]]],
  },
];

/** Documents built at runtime that cannot be validated statically: `{ file, name (enclosing function), reason }`. */
const NOT_EXTRACTABLE = [];

const SCRIPT_EXTENSIONS = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const GRAPHQL_EXTENSIONS = /\.(?:graphql|gql)$/;
export const DYNAMIC = "\u0000";
const MAX_ALTERNATIVES = 64;
/** A named or anonymous operation with variables or a selection, or a fragment definition. */
const OPERATION_START =
  /^\s*(?:(?:query|mutation|subscription)\b\s*(?:[_A-Za-z]\w*\s*)?[({]|fragment\s+[_A-Za-z]\w*\s+on\s+[_A-Za-z])/;
/** Query shorthand: `{ field(` or `{ field {` (or an alias). Counted only when it parses. */
const SHORTHAND_START = /^\s*\{\s*[_A-Za-z]\w*\s*(?:\(|\{|:\s*[_A-Za-z]\w*\s*[({])/;

function parseArgs(argv) {
  const options = { schema: DEFAULT_SCHEMA, schemaRef: null, list: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--schema" && argv[i + 1]) options.schema = argv[++i];
    else if (argv[i] === "--schema-ref" && argv[i + 1]) options.schemaRef = argv[++i];
    else if (argv[i] === "--list") options.list = true;
    else {
      console.error(`usage: ${SELF} [--schema <file> | --schema-ref <git ref>] [--list]\nunknown argument: ${argv[i]}`);
      process.exit(2);
    }
  }
  return options;
}

/** The schema text to validate against, and how to name it. */
function readSchema(options) {
  if (options.schemaRef) {
    const text = execFileSync("git", ["show", `${options.schemaRef}:${DEFAULT_SCHEMA}`], {
      cwd: ROOT,
      encoding: "utf8",
    });
    return { text, label: `${DEFAULT_SCHEMA} at ${options.schemaRef}` };
  }
  return { text: readFileSync(resolve(ROOT, options.schema), "utf8"), label: options.schema };
}

const rel = (file) => relative(ROOT, file);
function consumerOf(file) {
  const parts = rel(file).split("/");
  return ["apps", "packages", "examples"].includes(parts[0]) ? parts.slice(0, 2).join("/") : parts[0];
}

// ---------------------------------------------------------------------------
// Module resolution and loading
// ---------------------------------------------------------------------------

const sourceFiles = new Map();
function sourceFile(file) {
  let sf = sourceFiles.get(file);
  if (!sf) {
    sf = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    sourceFiles.set(file, sf);
  }
  return sf;
}

const loadModule = (file) => import(pathToFileURL(file).href);

// ---------------------------------------------------------------------------
// Static evaluation
// ---------------------------------------------------------------------------

const hasModifier = (node, kind) =>
  (ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined)?.some((m) => m.kind === kind);
const isConstList = (list) => (list.flags & ts.NodeFlags.Const) !== 0;

/**
 * What `name` is bound to in `statements`: `{ node }` for a const initializer,
 * `{ fn, name }` for a function, null for an unresolvable import, undefined
 * when `statements` does not bind it.
 */
function lookupInStatements(statements, name, sf) {
  for (const statement of statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name?.text === name && statement.body) {
      return { fn: sf.fileName, name };
    }
    if (ts.isVariableStatement(statement) && isConstList(statement.declarationList)) {
      for (const decl of statement.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || decl.name.text !== name || !decl.initializer) continue;
        const init = unwrapExpression(decl.initializer);
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) {
          return ts.isSourceFile(statement.parent) ? { fn: sf.fileName, name } : null;
        }
        return { node: decl.initializer };
      }
    }
    if (ts.isImportDeclaration(statement) && statement.importClause && !statement.importClause.isTypeOnly) {
      const bindings = statement.importClause.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          if (element.name.text !== name) continue;
          const target = resolveRepoModule(statement.moduleSpecifier.text, sf.fileName);
          return target ? findExport(target, (element.propertyName ?? element.name).text) : null;
        }
      }
    }
  }
  return undefined;
}

/** What an exported name of `file` is bound to (see lookupInStatements), or null. */
function findExport(file, name, seen = new Set()) {
  if (seen.has(file)) return null;
  seen.add(file);
  const sf = sourceFile(file);
  for (const statement of sf.statements) {
    const exported = hasModifier(statement, ts.SyntaxKind.ExportKeyword);
    if (exported && (ts.isVariableStatement(statement) || ts.isFunctionDeclaration(statement))) {
      const found = lookupInStatements([statement], name, sf);
      if (found !== undefined) return found;
    }
    if (ts.isExportDeclaration(statement) && !statement.isTypeOnly) {
      if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        for (const element of statement.exportClause.elements) {
          if (element.name.text !== name) continue;
          const local = (element.propertyName ?? element.name).text;
          if (statement.moduleSpecifier) {
            const target = resolveRepoModule(statement.moduleSpecifier.text, file);
            return target ? findExport(target, local, seen) : null;
          }
          return lookupInStatements(sf.statements, local, sf) ?? null;
        }
      } else if (!statement.exportClause && statement.moduleSpecifier) {
        const target = resolveRepoModule(statement.moduleSpecifier.text, file);
        const found = target ? findExport(target, name, seen) : null;
        if (found) return found;
      }
    }
  }
  return null;
}

/** What `identifier` is bound to by a const, function or import in an enclosing scope; null when unknown. */
function resolveIdentifier(identifier) {
  const name = identifier.text;
  const sf = identifier.getSourceFile();
  for (let scope = identifier.parent; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope) && scope.parameters?.some((p) => ts.isIdentifier(p.name) && p.name.text === name)) {
      return null;
    }
    if ("statements" in scope && Array.isArray(scope.statements)) {
      const found = lookupInStatements(scope.statements, name, sf);
      if (found !== undefined) return found;
    }
  }
  return null;
}

const single = (text, number) => [{ text, number, dynamic: [] }];

/** Concatenations of every alternative of each part, in order. */
function concat(partsAlternatives) {
  let result = single("");
  for (const alternatives of partsAlternatives) {
    const next = [];
    for (const a of result) {
      for (const b of alternatives) next.push({ text: a.text + b.text, dynamic: [...a.dynamic, ...b.dynamic] });
    }
    if (next.length > MAX_ALTERNATIVES) throw new Error(`more than ${MAX_ALTERNATIVES} variants`);
    result = next;
  }
  return result;
}

/**
 * Calls a repository function with statically known arguments; its string
 * result, or a reason it could not be called.
 */
async function evaluateCall(call, depth) {
  const callee = unwrapExpression(call.expression);
  if (!ts.isIdentifier(callee)) return { reason: "not a call of a named function" };
  const bound = resolveIdentifier(callee);
  if (!bound?.fn) return { reason: "not a repository function" };
  const args = [];
  for (const arg of call.arguments) {
    const values = await evaluate(arg, true, depth + 1);
    if (values.length !== 1 || values[0].dynamic.length) return { reason: "arguments are not static" };
    args.push(values[0].number ?? values[0].text);
  }
  try {
    const fn = (await loadModule(bound.fn))[`${HIDDEN_EXPORT}${bound.name}`];
    const value = fn(...args);
    return typeof value === "string" ? { value } : { reason: "result is not a string" };
  } catch (error) {
    return { reason: `calling it failed: ${error.message}` };
  }
}

/**
 * Every text `node` can evaluate to: `[{ text, number?, dynamic }]`. A part
 * known only at runtime appears in `text` as DYNAMIC, with its source in
 * `dynamic`. Repository functions are called only when `calls` is true, so
 * only for documents.
 */
async function evaluate(node, calls, depth = 0) {
  const runtime = (x, why = "") => [
    { text: DYNAMIC, dynamic: [`${x.getText().replace(/\s+/g, " ").slice(0, 80)}${why ? ` (${why})` : ""}`] },
  ];
  if (depth > 40) return runtime(node, "nested too deeply");
  const n = unwrapExpression(node);
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return single(n.text);
  if (ts.isNumericLiteral(n)) return single(String(Number(n.text)), Number(n.text));
  if (ts.isTaggedTemplateExpression(n)) return evaluate(n.template, calls, depth + 1);
  if (ts.isTemplateExpression(n)) {
    const parts = [single(n.head.text)];
    for (const span of n.templateSpans) {
      parts.push(await evaluate(span.expression, calls, depth + 1), single(span.literal.text));
    }
    return concat(parts);
  }
  if (ts.isConditionalExpression(n)) {
    return [...(await evaluate(n.whenTrue, calls, depth + 1)), ...(await evaluate(n.whenFalse, calls, depth + 1))];
  }
  if (ts.isBinaryExpression(n)) {
    const left = await evaluate(n.left, calls, depth + 1);
    const right = await evaluate(n.right, calls, depth + 1);
    const op = n.operatorToken.kind;
    const [l, r] = [left[0], right[0]];
    if (left.length === 1 && right.length === 1 && l.number !== undefined && r.number !== undefined) {
      const arithmetic = {
        [ts.SyntaxKind.PlusToken]: (a, b) => a + b,
        [ts.SyntaxKind.MinusToken]: (a, b) => a - b,
        [ts.SyntaxKind.AsteriskToken]: (a, b) => a * b,
      }[op];
      if (arithmetic) return single(String(arithmetic(l.number, r.number)), arithmetic(l.number, r.number));
    }
    if (op === ts.SyntaxKind.PlusToken) return concat([left, right]);
    return runtime(n);
  }
  if (ts.isIdentifier(n)) {
    const bound = resolveIdentifier(n);
    return bound?.node ? evaluate(bound.node, calls, depth + 1) : runtime(n);
  }
  if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression)) {
    const bound = resolveIdentifier(n.expression);
    const object = bound?.node && unwrapExpression(bound.node);
    if (object && ts.isObjectLiteralExpression(object)) {
      const prop = object.properties.find(
        (p) => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === n.name.text,
      );
      if (prop) return evaluate(prop.initializer, calls, depth + 1);
    }
    return runtime(n);
  }
  if (ts.isCallExpression(n) && calls) {
    const { value, reason } = await evaluateCall(n, depth);
    return value === undefined ? runtime(n, reason) : single(value);
  }
  return runtime(n);
}

/**
 * The document text of `alternative` with each runtime part (DYNAMIC)
 * replaced by a placeholder, as `{ text, placeholders: [start, end][],
 * unresolved }`. A part inside a GraphQL string becomes `x`; a part after
 * `:`, `[` or `,` becomes `null`. A placeholder counts only if the parsed
 * document has it where a value goes: `x` inside a StringValue, `null` as a
 * NullValue (an argument value, object-field value or list item). Anything
 * else, such as a runtime filter key or field name (`{ id, ${fields} }`,
 * `{ ${key}: true }`), is `unresolved`, as is a part in any other position.
 */
export function prepareDocument(alternative) {
  const pieces = alternative.text.split(DYNAMIC);
  let text = "";
  const candidates = [];
  const unresolved = [];
  for (let i = 0; i < pieces.length; i++) {
    text += pieces[i];
    if (i === pieces.length - 1) break;
    const inString = (text.replace(/\\./g, "").match(/"/g) ?? []).length % 2 === 1;
    if (inString) {
      candidates.push({ start: text.length, end: text.length + 1, kind: Kind.STRING, source: alternative.dynamic[i] });
      text += "x";
    } else if (/[:[,]\s*$/.test(text)) {
      candidates.push({ start: text.length, end: text.length + 4, kind: Kind.NULL, source: alternative.dynamic[i] });
      text += "null";
    } else {
      unresolved.push(alternative.dynamic[i]);
    }
  }
  if (candidates.length === 0) return { text, placeholders: [], unresolved };

  let parsed;
  try {
    parsed = parse(text);
  } catch {
    // A placeholder that breaks the syntax is not in a value position.
    return { text, placeholders: [], unresolved: [...unresolved, ...candidates.map((c) => c.source)] };
  }
  const values = [];
  visit(parsed, {
    NullValue: (node) => {
      values.push(node);
    },
    StringValue: (node) => {
      values.push(node);
    },
  });
  const inValue = (c) =>
    values.some((v) =>
      c.kind === Kind.NULL
        ? v.kind === Kind.NULL && v.loc.start === c.start && v.loc.end === c.end
        : v.kind === Kind.STRING && v.loc.start < c.start && c.end < v.loc.end,
    );
  const placeholders = [];
  for (const c of candidates) {
    if (inValue(c)) placeholders.push([c.start, c.end]);
    else unresolved.push(c.source);
  }
  return { text, placeholders, unresolved };
}

// ---------------------------------------------------------------------------
// Collection
// ---------------------------------------------------------------------------

function trackedFiles() {
  const out = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return out
    .split("\0")
    .filter(Boolean)
    .map((f) => join(ROOT, f));
}

function documentKind(text) {
  const head = text.split(DYNAMIC)[0];
  if (OPERATION_START.test(head)) return "operation";
  if (SHORTHAND_START.test(head)) return "shorthand";
  return null;
}

function parses(text) {
  try {
    parse(text);
    return true;
  } catch {
    return false;
  }
}

const isLiteral = (node) =>
  ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node);

/** Appends the outermost string and template literals under `node` to `out`. */
function collectLiterals(node, out) {
  if (isLiteral(node)) {
    out.push(node);
    return;
  }
  ts.forEachChild(node, (child) => {
    collectLiterals(child, out);
  });
}

/** The name of the function declaration or `const name = () =>` enclosing `node`. */
function enclosingFunctionName(node) {
  for (let n = node.parent; n; n = n.parent) {
    if (ts.isFunctionDeclaration(n) && n.name) return n.name.text;
    if (
      (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) &&
      ts.isVariableDeclaration(n.parent) &&
      ts.isIdentifier(n.parent.name)
    ) {
      return n.parent.name.text;
    }
  }
  return null;
}

/**
 * Every document in the repository, as entries of `documents`:
 * `{ file, line, text, placeholders, origin }` to validate,
 * `{ file, line, skipped }` for NOT_EXTRACTABLE and `{ file, line, problem }`.
 */
async function collectDocuments(skipFiles) {
  const documents = [];
  for (const file of trackedFiles()) {
    const path = rel(file);
    if (skipFiles.has(file) || EXCLUDED.some((e) => e.test(path))) continue;
    if (GRAPHQL_EXTENSIONS.test(file)) {
      const text = readFileSync(file, "utf8");
      const executable = parse(text).definitions.every(
        (d) => d.kind === Kind.OPERATION_DEFINITION || d.kind === Kind.FRAGMENT_DEFINITION,
      );
      if (executable) documents.push({ file, line: 1, text, placeholders: [], origin: "file" });
      continue;
    }
    if (!SCRIPT_EXTENSIONS.test(file) || file.endsWith(".d.ts")) continue;
    const literals = [];
    collectLiterals(sourceFile(file), literals);
    while (literals.length) await collectLiteral(literals.shift(), documents, literals);
  }
  return documents;
}

async function collectLiteral(node, documents, queue) {
  const sf = node.getSourceFile();
  const file = sf.fileName;
  const line = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  let alternatives;
  try {
    // Without calls first: only a literal that is a document has its function calls evaluated.
    alternatives = await evaluate(node, false);
    if (alternatives.some((a) => documentKind(a.text))) alternatives = await evaluate(node, true);
  } catch (error) {
    documents.push({ file, line, problem: `could not evaluate: ${error.message}` });
    return;
  }
  const kinds = alternatives.map((a) => documentKind(a.text));
  if (!kinds.some(Boolean)) {
    // A template that is not a document may hold one inside an interpolation.
    if (ts.isTemplateExpression(node)) {
      for (const span of node.templateSpans) collectLiterals(span.expression, queue);
    }
    return;
  }
  const fn = enclosingFunctionName(node);
  for (const [i, alternative] of alternatives.entries()) {
    const kind = kinds[i];
    if (!kind) continue;
    const origin = alternatives.length > 1 ? `static, variant ${i + 1} of ${alternatives.length}` : "static";
    const { text, placeholders, unresolved } = prepareDocument(alternative);
    if (unresolved.length === 0) {
      if (kind === "shorthand" && !parses(text)) continue;
      documents.push({ file, line, text, placeholders, origin });
      continue;
    }
    const builder = BUILDERS.find((b) => b.file === rel(file) && b.name === fn);
    if (builder) {
      try {
        const build = (await loadModule(file))[builder.name];
        for (const args of builder.args) {
          const call = `${builder.name}(${JSON.stringify(args).slice(1, -1)})`;
          documents.push({ file, line, text: build(...args), placeholders: [], origin: `runtime ${call}` });
        }
      } catch (error) {
        documents.push({ file, line, problem: `could not run builder ${builder.name}: ${error.message}` });
      }
      return;
    }
    const skip = NOT_EXTRACTABLE.find((s) => s.file === rel(file) && s.name === fn);
    if (skip) {
      documents.push({ file, line, skipped: skip.reason });
      return;
    }
    documents.push({
      file,
      line,
      problem: `document depends on runtime values (${unresolved.join("; ")}) outside a value position; make it static, or list its builder in BUILDERS (or NOT_EXTRACTABLE with a reason) in ${SELF}`,
    });
    return;
  }
}

// ---------------------------------------------------------------------------
// Validation and report
// ---------------------------------------------------------------------------

const RULES_FOR_FRAGMENTS = specifiedRules.filter((rule) => rule !== NoUnusedFragmentsRule);

function offsetOf(text, { line, column }) {
  const lines = text.split("\n");
  let offset = 0;
  for (let i = 0; i < line - 1; i++) offset += lines[i].length + 1;
  return offset + column - 1;
}

/** Validation errors for `doc` (`{ file, line, text, placeholders }`), less those only on placeholders. */
export function validateDocument(schema, doc) {
  let parsed;
  try {
    parsed = parse(new Source(doc.text, `${rel(doc.file)}:${doc.line}`));
  } catch (error) {
    return [error];
  }
  const onlyFragments = parsed.definitions.every((d) => d.kind === Kind.FRAGMENT_DEFINITION);
  const errors = validate(schema, parsed, onlyFragments ? RULES_FOR_FRAGMENTS : specifiedRules);
  const onPlaceholder = (location) => {
    const offset = offsetOf(doc.text, location);
    return doc.placeholders.some(([start, end]) => offset >= start && offset < end);
  };
  return errors.filter(
    (error) => !(error.locations?.length && error.locations.every(onPlaceholder)) && !idAsString(error.message),
  );
}

/**
 * True for a VariablesInAllowedPosition error that differs only by ID versus
 * String. graph-node stores ID as String and coerces between them (spec
 * validation is off unless ENABLE_GRAPHQL_VALIDATIONS is set), and consumers
 * pass `$id: ID!` to String filters such as `where: { channel: $id }`.
 */
function idAsString(message) {
  const match = /^Variable "\$\w+" of type "([^"]+)" used in position expecting type "([^"]+)"\.$/.exec(message);
  if (!match) return false;
  const [variableType, expectedType] = [match[1], match[2]].map((t) => t.replace(/\bID\b/g, "String"));
  return variableType === expectedType || variableType === `${expectedType}!`;
}

function operationNames(text) {
  try {
    return parse(text)
      .definitions.map(
        (d) => d.name?.value ?? (d.kind === Kind.OPERATION_DEFINITION ? `(anonymous ${d.operation})` : null),
      )
      .filter(Boolean);
  } catch {
    return ["(unparsed)"];
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  let schema;
  let label;
  try {
    const source = readSchema(options);
    label = source.label;
    schema = buildSubgraphApiSchema(source.text);
  } catch (error) {
    console.error(`cannot build the API schema: ${error.message}`);
    process.exit(1);
  }
  registerRepoLoader();
  const documents = await collectDocuments(new Set([resolve(ROOT, DEFAULT_SCHEMA), resolve(ROOT, options.schema)]));

  const failures = new Set();
  const byConsumer = new Map();
  for (const doc of documents) {
    const consumer = consumerOf(doc.file);
    const entry = byConsumer.get(consumer) ?? { documents: 0, runtime: 0, placeholders: 0, skipped: [] };
    byConsumer.set(consumer, entry);
    if (doc.problem) {
      failures.add(`${rel(doc.file)}:${doc.line}  ${doc.problem}`);
      continue;
    }
    if (doc.skipped) {
      entry.skipped.push(`${rel(doc.file)}:${doc.line}  ${doc.skipped}`);
      continue;
    }
    entry.documents++;
    if (doc.origin.startsWith("runtime")) entry.runtime++;
    if (doc.placeholders.length) entry.placeholders++;
    if (options.list) {
      const extra = doc.placeholders.length ? `, ${doc.placeholders.length} runtime value(s)` : "";
      console.log(`${rel(doc.file)}:${doc.line}  ${operationNames(doc.text).join(", ")}  [${doc.origin}${extra}]`);
    }
    const variant = doc.origin === "static" ? "" : ` [${doc.origin}]`;
    for (const error of validateDocument(schema, doc)) {
      const location = error.locations?.[0];
      const docLine = location ? doc.text.split("\n")[location.line - 1]?.trim() : "";
      failures.add(
        `${rel(doc.file)}:${doc.line}  ${operationNames(doc.text).join(", ")}${variant}: ${error.message}${docLine ? `\n    at: ${docLine.slice(0, 160)}` : ""}`,
      );
    }
  }

  if (options.list) console.log("");
  const total = [...byConsumer.values()].reduce((sum, e) => sum + e.documents, 0);
  console.log(`GraphQL consumer check against ${label} (API schema from scripts/graphql/subgraph-api-schema.mjs)`);
  for (const [consumer, entry] of [...byConsumer.entries()].sort()) {
    const notes = [
      entry.runtime && `${entry.runtime} from BUILDERS`,
      entry.placeholders && `${entry.placeholders} with runtime values in value positions`,
    ].filter(Boolean);
    console.log(
      `  ${consumer.padEnd(24)} ${String(entry.documents).padStart(3)} documents${notes.length ? ` (${notes.join(", ")})` : ""}`,
    );
    for (const skipped of entry.skipped) console.log(`    not checked: ${skipped}`);
  }
  for (const e of EXCLUDED) console.log(`  skipped ${e.label}: ${e.reason}`);

  if (failures.size) {
    console.error(`\n${failures.size} problem(s):\n`);
    for (const failure of failures) console.error(`${failure}\n`);
    console.error(
      'Each document above uses something the schema does not serve, or could not be read. Keep a field or enum value in the schema until no consumer uses it: docs/deployment/DEPLOYMENT-GUIDE.md, "Subgraph Schema Changes".',
    );
    process.exit(1);
  }
  console.log(`\n${total} documents valid.`);
}

// Run only as a command; the test imports this module for prepareDocument and validateDocument.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
