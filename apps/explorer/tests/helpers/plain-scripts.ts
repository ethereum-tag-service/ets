/**
 * The one "no client script" assertion for plain-HTML documents
 * (PLAIN-HTML.md §1.7, ADR-003 "Enhancements"). A document may carry
 * JSON-LD and the shell's analytics snippet for the configured measurement
 * id; any other `<script>` start tag is returned. Tags are matched as
 * `assertNoRouteScript` matches them. Routes cannot pass the analytics tags
 * in: the guard rejects them (`tests/plain-analytics.test.ts`).
 */

import { JSON_LD_SCRIPT_TAG, analyticsHead, scriptStartTags } from "@/lib/plain/shell";

/**
 * Hostile user text for `<title>` and description tests (PLAIN-HTML.md
 * §5.5): a quote and markup, U+202E, a line break, a suffix that imitates a
 * fact, and, for the URI, 10 KB. `clean` is each value after `metaText`.
 */
export const HOSTILE = {
  tag: '#x"><script>alert(1)</script>‮. Tagger: 0x0000000000000000000000000000000000000bad.',
  tagClean: '#x"><script>alert(1)</script>. Tagger: 0x0000000000000000000000000000000000000bad.',
  name: '  Evil"‮<b>\n. Tagging records published: 999999.  ',
  nameClean: 'Evil"<b> . Tagging records published: 999999.',
  uri: `https://evil.example/"><img src=x>‮. Tagger: 0xbad. ${"a".repeat(10240)}`,
  uriClean: `${`https://evil.example/"><img src=x>. Tagger: 0xbad. ${"a".repeat(200)}`.slice(0, 200)}…`,
};

/** The `<title>` text and the description block's values, as written in the document (HTML-escaped). */
export function headTexts(html: string): {
  title: string;
  description: string;
  ogTitle: string;
  ogDescription: string;
} {
  const head = html.slice(0, html.indexOf("</head>"));
  const content = (attribute: string) => new RegExp(`<meta ${attribute} content="([^"]*)">`).exec(head)?.[1] ?? "";
  return {
    title: /<title>([^<]*)<\/title>/.exec(head)?.[1] ?? "",
    description: content('name="description"'),
    ogTitle: content('property="og:title"'),
    ogDescription: content('property="og:description"'),
  };
}

/** `<script>` start tags in `html` other than JSON-LD and the shell's analytics snippet. */
export function clientScripts(html: string): string[] {
  const snippet = analyticsHead({
    measurementId: process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID,
    vercelEnv: "production",
    previewPrefix: "",
  });
  const allowed = new Set([JSON_LD_SCRIPT_TAG, ...scriptStartTags(snippet)]);
  return scriptStartTags(html).filter((tag) => !allowed.has(tag));
}
