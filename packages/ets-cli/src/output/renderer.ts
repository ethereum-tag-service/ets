import type { CommandResult, OutputFormat } from "./types.js";

let currentFormat: OutputFormat = "text";

export function setOutputFormat(format: OutputFormat): void {
  currentFormat = format;
}

export function getOutputFormat(): OutputFormat {
  return currentFormat;
}

export function isJsonMode(): boolean {
  return currentFormat === "json";
}

export function isQuietMode(): boolean {
  return currentFormat === "quiet";
}

/**
 * Removes control characters from text that came from a contract or the
 * subgraph before it is printed to a terminal: C0 controls (U+0000 to
 * U+001F, which include ESC), DEL (U+007F) and C1 controls (U+0080 to
 * U+009F, which include the one-character control sequence introducer).
 * A terminal would act on them: move the cursor, recolour or rewrite lines.
 *
 * For human-readable output only. JSON output carries the value unchanged;
 * JSON.stringify escapes these characters.
 */
export function stripTerminalControls(text: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: removing control characters is the purpose
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, "");
}

/**
 * Render a command result in the current output format.
 * - text: no-op (caller handles human output via chalk/ora)
 * - json: prints structured JSON to stdout
 * - quiet: prints nothing (exit code only)
 */
export function renderResult(result: CommandResult): void {
  switch (currentFormat) {
    case "json":
      // Stable JSON contract for automation consumers
      console.log(JSON.stringify(result));
      break;
    case "quiet":
      // Exit code only — nothing printed
      break;
    case "text":
      // Text mode: caller handles output (chalk, ora, etc.)
      // This function is a no-op for text — the caller already printed.
      break;
  }
}

/**
 * Render an error and exit with the appropriate code.
 */
export function renderError(result: CommandResult, exitCode = 1): never {
  if (currentFormat === "json") {
    console.log(JSON.stringify(result));
  } else if (currentFormat === "text") {
    // Text mode errors are handled by the caller (chalk.red, spinner.fail)
  }
  process.exit(exitCode);
}
