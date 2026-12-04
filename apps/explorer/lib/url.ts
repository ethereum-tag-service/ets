/** Returns the URL only if it's a safe external scheme (http/https); otherwise null. */
export function safeExternalUrl(uri: string | null | undefined): string | null {
  if (!uri) return null;
  try {
    const u = new URL(uri.trim());
    return u.protocol === "http:" || u.protocol === "https:" ? uri : null;
  } catch {
    return null;
  }
}

/** `https://` in any case, then only the characters RFC 3986 allows in a URI. No space, control, quote, backslash or non-ASCII character. */
const OWNER_HTTPS_URL = /^https:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+$/i;

/**
 * The link policy for a URL a channel owner set (`Channel.url`,
 * PLAIN-HTML.md §7 "Channel URL and description"). The contract accepts any
 * bytes, so the value is untrusted text. It is a link only when all of these
 * hold; otherwise the caller shows it as text:
 *
 * - it starts with `https://` and holds only RFC 3986 URI characters, so no
 *   whitespace, control, bidi control, quote, backslash or non-ASCII
 *   character (an internationalized host is written in its `xn--` form);
 * - it parses as an absolute URL whose protocol is exactly `https:`;
 * - it has no username or password (`https://shown.example@other.example`);
 * - the host as written is the host the parser reads, ignoring case, and is
 *   followed by `/`, `?`, `#` or the end. This rejects a percent-encoded
 *   host, a numeric IPv4 host in another base, an explicit `:443` and extra
 *   slashes: the reader sees the host the link opens.
 *
 * Returns the value unchanged, to be escaped into `href`. Nothing is
 * fetched from it.
 */
export function ownerHttpsLink(value: string | null | undefined): string | null {
  if (!value || !OWNER_HTTPS_URL.test(value)) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || !parsed.host) return null;
  const written = value.slice("https://".length);
  if (written.slice(0, parsed.host.length).toLowerCase() !== parsed.host) return null;
  const next = written.charAt(parsed.host.length);
  return next === "" || next === "/" || next === "?" || next === "#" ? value : null;
}

/**
 * Tagscan's explicit safe-loading policy for producer-asserted image URIs
 * (AUTONOMOUS-TARGET-DATA-SPEC §11.4): images render only from https: URLs,
 * lazily, with `referrerPolicy="no-referrer"`, and fall back to the neutral
 * frame on load error. Every other scheme (http:, data:, javascript:, ipfs:,
 * blob:, …) returns null and the UI shows no image at all.
 */
export function safeImageUrl(uri: string | null | undefined): string | null {
  if (!uri) return null;
  const trimmed = uri.trim();
  try {
    return new URL(trimmed).protocol === "https:" ? trimmed : null;
  } catch {
    return null;
  }
}
