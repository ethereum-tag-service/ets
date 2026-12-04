/**
 * Feature flags for the Explorer UI.
 *
 * Each flag reads a NEXT_PUBLIC_* env var once at module load and exports
 * a plain boolean. Safe for both server and client (Next.js inlines
 * NEXT_PUBLIC_ vars at build time).
 */

/** When true, sponsor-related UI elements (badges, attribution, metrics) are rendered. */
export const SPONSOR_UI_ENABLED = process.env.NEXT_PUBLIC_SPONSOR_UI_ENABLED === "true";

/** When true, Channel API capability and provenance surfaces are rendered. */
export const CHANNEL_API_UI_ENABLED = process.env.NEXT_PUBLIC_CHANNEL_API_UI_ENABLED === "true";
