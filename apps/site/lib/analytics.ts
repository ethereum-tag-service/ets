/**
 * GA4 on the hub (`ets-zpdc.11`), gated as Tagscan gates it
 * (`apps/explorer/lib/plain/shell.ts` `analyticsGate`): Google's gtag.js
 * loader and its config, with the automatic `page_view` as the only event.
 *
 * Emitted only with a valid measurement id on a Vercel production deployment
 * that is not staging. `site-staging` builds `main` as its own production
 * (docs/deployment/ETS-XYZ-RELEASE.md), so `VERCEL_ENV` alone would let
 * staging.ets.xyz send into production data; `NEXT_PUBLIC_SITE_ENV=staging`
 * closes the gate there. Previews and local builds send nothing.
 */

/** A GA4 measurement id. Any other value emits no analytics. */
const GA_MEASUREMENT_ID = /^G-[A-Z0-9]+$/;

/** What decides whether the page carries the analytics snippet. */
export interface AnalyticsEnv {
  /** `NEXT_PUBLIC_GA_MEASUREMENT_ID`, trimmed. */
  measurementId: string | undefined;
  /** `NEXT_PUBLIC_VERCEL_ENV`, else `VERCEL_ENV`: `production`, `preview` or `development` on Vercel; unset elsewhere. */
  vercelEnv: string | undefined;
  /** `NEXT_PUBLIC_SITE_ENV`: `staging` on staging.ets.xyz, unset in production. */
  siteEnv: string | undefined;
}

/** The gate's inputs as this build reads them. */
export function analyticsEnv(): AnalyticsEnv {
  return {
    measurementId: process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim(),
    vercelEnv: process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.VERCEL_ENV,
    siteEnv: process.env.NEXT_PUBLIC_SITE_ENV,
  };
}

/** The measurement id to tag the page with, or null when the gate is closed. */
export function analyticsMeasurementId({ measurementId, vercelEnv, siteEnv }: AnalyticsEnv): string | null {
  if (!measurementId || !GA_MEASUREMENT_ID.test(measurementId)) return null;
  if (vercelEnv !== "production" || siteEnv === "staging") return null;
  return measurementId;
}
