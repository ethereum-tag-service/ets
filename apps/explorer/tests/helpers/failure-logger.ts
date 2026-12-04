/**
 * Failure logging helpers for sponsor UI tests.
 *
 * When an assertion fails in a sponsor-aware test, these helpers emit
 * structured debug context instead of opaque diffs.
 */

export interface FailureContext {
  route: string;
  flagState: boolean;
  graphqlVariables?: Record<string, unknown>;
  entityIds?: string[];
  error?: unknown;
}

/**
 * Format a failure context into a readable diagnostic string.
 */
export function formatFailureContext(ctx: FailureContext): string {
  const lines = [
    "[sponsor-test-failure]",
    `  route:      ${ctx.route}`,
    `  flag:       SPONSOR_UI_ENABLED=${ctx.flagState}`,
  ];

  if (ctx.graphqlVariables) {
    lines.push(`  gql vars:   ${JSON.stringify(ctx.graphqlVariables)}`);
  }

  if (ctx.entityIds?.length) {
    lines.push(`  entity IDs: ${ctx.entityIds.join(", ")}`);
  }

  if (ctx.error) {
    const msg = ctx.error instanceof Error ? ctx.error.message : String(ctx.error);
    lines.push(`  error:      ${msg}`);
  }

  return lines.join("\n");
}

/**
 * Assert with structured failure logging.
 * Wraps expect() so failures include route/flag/entity context.
 */
export function assertWithContext<T>(ctx: FailureContext, actual: T, check: (val: T) => void): void {
  try {
    check(actual);
  } catch (e) {
    ctx.error = e;
    console.error(formatFailureContext(ctx));
    throw e;
  }
}
