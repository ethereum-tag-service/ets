/**
 * Path prefix of the plain-HTML pages. It was `/plain` while they ran beside
 * the Pages Router scanner; the `ets-o1lk.15` cutover moved `app/plain/*` to
 * `app/*` and set it to "", which also drops the preview `X-Robots-Tag`
 * (`lib/plain/http.ts`) and lets the analytics snippet emit
 * (`lib/plain/shell.ts`).
 */
export const PREVIEW_PREFIX = "";
