/**
 * Module resolution for repository files, and Node module hooks that let the
 * consumer check import repository TypeScript.
 *
 * Specifiers resolve as the importing file's tsconfig resolves them (`@/...`
 * paths, extensionless relative imports, workspace packages), and .ts/.tsx
 * files are transpiled to ES modules with TypeScript. Each module also
 * exports its top-level functions under HIDDEN_EXPORT names, so the check can
 * call a helper such as `rankWindows("...ObsFields")` that its module does
 * not export.
 *
 * The hooks are registered with `module.register` (Node 20.6 and later), so
 * the check runs on the repository's pinned Node 20 as well as Node 22.
 */

import { readFileSync, realpathSync } from "node:fs";
import { builtinModules, register } from "node:module";
import { dirname, extname, resolve as resolvePath, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

export const ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "../..");
export const HIDDEN_EXPORT = "__graphqlCheck_";
const TS_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts"]);

const compilerOptionsByConfig = new Map();
function compilerOptionsFor(file) {
  const config = ts.findConfigFile(dirname(file), ts.sys.fileExists, "tsconfig.json");
  if (!config) {
    return { allowJs: true, moduleResolution: ts.ModuleResolutionKind.Bundler, module: ts.ModuleKind.ESNext };
  }
  let options = compilerOptionsByConfig.get(config);
  if (!options) {
    const read = ts.readConfigFile(config, ts.sys.readFile);
    options = ts.parseJsonConfigFileContent(read.config ?? {}, ts.sys, dirname(config)).options;
    options.allowJs = true;
    compilerOptionsByConfig.set(config, options);
  }
  return options;
}

/** The repository source file (workspace packages included) `specifier` resolves to from `file`, or null. */
export function resolveRepoModule(specifier, file) {
  const resolved = ts.resolveModuleName(specifier, file, compilerOptionsFor(file), ts.sys).resolvedModule;
  if (!resolved || resolved.resolvedFileName.endsWith(".d.ts")) return null;
  const real = realpathSync(resolved.resolvedFileName);
  if (!real.startsWith(ROOT + sep) || real.includes(`${sep}node_modules${sep}`)) return null;
  return real;
}

/** `node` without parentheses, `as`, `satisfies`, type assertions and `!`. */
export function unwrapExpression(node) {
  let n = node;
  while (
    ts.isParenthesizedExpression(n) ||
    ts.isAsExpression(n) ||
    ts.isSatisfiesExpression(n) ||
    ts.isTypeAssertionExpression(n) ||
    ts.isNonNullExpression(n)
  ) {
    n = n.expression;
  }
  return n;
}

/** Top-level functions of `source` (declarations and `const f = () =>`). */
function topLevelFunctions(file, source) {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const names = [];
  for (const statement of sf.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name && statement.body) names.push(statement.name.text);
    if (ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) {
        const init = decl.initializer && unwrapExpression(decl.initializer);
        if (ts.isIdentifier(decl.name) && init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init))) {
          names.push(decl.name.text);
        }
      }
    }
  }
  return names;
}

const isRepoFile = (file) => file.startsWith(ROOT + sep);

/** Node resolve hook: repository specifiers resolve through the importing file's tsconfig. */
export async function resolve(specifier, context, nextResolve) {
  const parent = context.parentURL?.startsWith("file:") ? fileURLToPath(context.parentURL) : null;
  if (parent && isRepoFile(parent) && !specifier.startsWith("node:") && !builtinModules.includes(specifier)) {
    const target = resolveRepoModule(specifier, parent);
    if (target && TS_EXTENSIONS.has(extname(target))) return { url: pathToFileURL(target).href, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}

/** Node load hook: repository TypeScript is transpiled to an ES module with its top-level functions exported. */
export async function load(url, context, nextLoad) {
  if (!url.startsWith("file:")) return nextLoad(url, context);
  const file = fileURLToPath(url);
  if (!isRepoFile(file) || !TS_EXTENSIONS.has(extname(file))) return nextLoad(url, context);
  const source = readFileSync(file, "utf8");
  const output = ts.transpileModule(source, {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const hidden = topLevelFunctions(file, source).map((name) => `${name} as ${HIDDEN_EXPORT}${name}`);
  const exports = hidden.length ? `\nexport { ${hidden.join(", ")} };\n` : "";
  return { format: "module", source: output + exports, shortCircuit: true };
}

/** Registers this module's hooks for every later import. */
export function registerRepoLoader() {
  register(import.meta.url);
}
