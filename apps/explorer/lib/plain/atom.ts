/**
 * Atom feeds of list pages (PLAIN-HTML.md §8.4): RFC 4287, paged per RFC
 * 5005. A feed holds the rows of the matching HTML page, in the same order.
 * Every feed carries a feed-level author, so entries without a natural
 * author are valid.
 */

import { escapeHtml, rfc3339 } from "./html";
import { scanUrl } from "./http";

export interface AtomPerson {
  name: string;
  uri: string;
}

export interface AtomEntry {
  /** The entity's canonical URL: entry `<id>` and `link rel="alternate"`. */
  url: string;
  title: string;
  /** Unix seconds. */
  published: number;
  updated: number;
  author?: AtomPerson;
  /** `link rel="related"`, when `targetExternalLink` returns a URL (§6 rule 3). */
  related?: string | null;
  categories?: readonly string[];
  summary?: string;
}

export interface AtomFeed {
  /** The HTML list URL, the same on every page. */
  id: string;
  title: string;
  subtitle: string;
  /** This page's `.atom` URL. */
  self: string;
  /** The HTML view of this page. */
  alternate: string;
  first: string;
  next: string | null;
  previous: string | null;
  /** Feed `<updated>` when the page has no entries: the indexed block time. */
  emptyUpdated: number;
  entries: readonly AtomEntry[];
}

/**
 * Text for XML content and attributes. Characters XML 1.0 forbids (C0
 * controls other than tab, newline and carriage return; U+FFFE, U+FFFF;
 * lone surrogates) would make the feed malformed, so they become U+FFFD.
 */
export function xmlText(value: string): string {
  let legal = "";
  for (const ch of value) legal += isXmlChar(ch.codePointAt(0) as number) ? ch : "�";
  return escapeHtml(legal);
}

/** XML 1.0 `Char`. Iterating a string by code point yields a lone surrogate as itself, which fails this. */
function isXmlChar(cp: number): boolean {
  return (
    cp === 0x9 ||
    cp === 0xa ||
    cp === 0xd ||
    (cp >= 0x20 && cp <= 0xd7ff) ||
    (cp >= 0xe000 && cp <= 0xfffd) ||
    (cp >= 0x10000 && cp <= 0x10ffff)
  );
}

const FEED_AUTHOR: AtomPerson = { name: "Tagscan", uri: scanUrl("/about") };

function person(p: AtomPerson): string {
  return `<author><name>${xmlText(p.name)}</name><uri>${xmlText(p.uri)}</uri></author>`;
}

function link(rel: string, href: string, type?: string): string {
  return `<link rel="${rel}"${type ? ` type="${type}"` : ""} href="${xmlText(href)}"/>`;
}

function entry(e: AtomEntry): string {
  const lines = [
    `<id>${xmlText(e.url)}</id>`,
    `<title>${xmlText(e.title)}</title>`,
    `<published>${rfc3339(e.published)}</published>`,
    `<updated>${rfc3339(e.updated)}</updated>`,
    e.author ? person(e.author) : "",
    link("alternate", e.url, "text/html"),
    e.related ? link("related", e.related) : "",
    ...(e.categories ?? []).map((term) => `<category term="${xmlText(term)}"/>`),
    e.summary ? `<summary type="text">${xmlText(e.summary)}</summary>` : "",
  ].filter(Boolean);
  return `  <entry>\n${lines.map((l) => `    ${l}`).join("\n")}\n  </entry>\n`;
}

/** Feed `<updated>`: the newest entry `<updated>` on the page. */
export function feedUpdated(feed: Pick<AtomFeed, "entries" | "emptyUpdated">): number {
  return feed.entries.length ? Math.max(...feed.entries.map((e) => e.updated)) : feed.emptyUpdated;
}

export function atomFeed(feed: AtomFeed): string {
  const head = [
    `<id>${xmlText(feed.id)}</id>`,
    `<title>${xmlText(feed.title)}</title>`,
    `<subtitle>${xmlText(feed.subtitle)}</subtitle>`,
    `<updated>${rfc3339(feedUpdated(feed))}</updated>`,
    person(FEED_AUTHOR),
    link("self", feed.self, "application/atom+xml"),
    link("alternate", feed.alternate, "text/html"),
    link("first", feed.first),
    feed.previous ? link("previous", feed.previous) : "",
    feed.next ? link("next", feed.next) : "",
  ].filter(Boolean);
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
${head.map((l) => `  ${l}`).join("\n")}
${feed.entries.map(entry).join("")}</feed>
`;
}
