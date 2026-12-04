import { ownerHttpsLink, safeExternalUrl } from "@/lib/url";
import { describe, expect, it } from "vitest";

describe("ownerHttpsLink (a channel owner's URL, PLAIN-HTML.md §7)", () => {
  it.each([
    ["https://tagcaster.app"],
    ["https://t4.ag"],
    ["https://example.com/"],
    ["https://example.com/a/b?x=1&y=2#frag"],
    ["https://example.com?x=1"],
    ["https://example.com#top"],
    ["https://example.com:8443/a"],
    ["HTTPS://Example.COM/Path"],
    ["https://xn--e1afmkfd.xn--p1ai/"],
    ["https://[2001:db8::1]/"],
    ["https://example.com/%E2%9C%93"],
    ["https://example.com/a'b(c)*"],
  ])("links %s, unchanged", (value) => {
    expect(ownerHttpsLink(value)).toBe(value);
  });

  it.each([
    // Absent.
    [null],
    [undefined],
    [""],
    ["   "],
    // Another scheme, or none.
    ["http://example.com"],
    ["javascript:alert(1)"],
    ["JaVaScRiPt:alert(1)"],
    ["javascript://example.com/%0aalert(1)"],
    ["data:text/html,<script>alert(1)</script>"],
    ["vbscript:msgbox(1)"],
    ["file:///etc/passwd"],
    ["ftp://example.com"],
    ["blob:https://example.com/x"],
    ["view-source:https://example.com"],
    ["//example.com"],
    ["/path"],
    ["example.com"],
    ["www.example.com"],
    ["tagcaster.app"],
    // https, but not `https://<host>` as written.
    ["https:example.com"],
    ["https:/example.com"],
    ["https:///example.com"],
    ["https://"],
    ["https:///"],
    ["https://?x=1"],
    ["https:\\\\example.com"],
    ["https://example.com\\@evil.example"],
    // Credentials: the text before @ is not the host.
    ["https://user:pass@example.com"],
    ["https://tagcaster.app@evil.example"],
    ["https://@example.com"],
    ["https://example.com:pass@evil.example/"],
    // The host as written is not the host the link opens.
    ["https://%65xample.com"],
    ["https://0x7f.0.0.1"],
    ["https://2130706433"],
    ["https://example.com:443/"],
    // Whitespace and control characters, anywhere.
    [" https://example.com"],
    ["https://example.com "],
    ["https://exa mple.com"],
    ["https://example.com/a b"],
    ["\thttps://example.com"],
    ["https://example.com\n"],
    ["https://exam\tple.com"],
    ["java\nscript:alert(1)"],
    ["\u0000https://example.com"],
    ["https://example.com/\u0000"],
    // Non-ASCII: homographs, bidi controls, invisible characters, fullwidth forms.
    ["https://аpple.com"],
    ["https://example.com/‮gpj.exe"],
    ["‮https://example.com"],
    ["https://example.com/​"],
    ["https://example。com"],
    ["https：//example.com"],
    ["https://example.com/café"],
    // Characters no URI holds unencoded.
    ['https://example.com/"onmouseover="alert(1)'],
    ["https://example.com/<script>"],
    ["https://example.com/`"],
    ["https://example.com/{x}|y^"],
  ])("does not link %j", (value) => {
    expect(ownerHttpsLink(value as string | null | undefined)).toBeNull();
  });
});

describe("safeExternalUrl", () => {
  it.each([
    ["https://clanker.world/clanker/0x1", "https://clanker.world/clanker/0x1"],
    ["http://example.com/x", "http://example.com/x"],
    ["  https://example.com/trimmed  ", "  https://example.com/trimmed  "],
  ])("passes safe http(s) URL %s", (input, expected) => {
    expect(safeExternalUrl(input)).toBe(expected);
  });

  it.each([
    ["javascript:alert(document.cookie)"],
    ["JavaScript:alert(1)"],
    ["data:text/html,<script>alert(1)</script>"],
    ["vbscript:msgbox(1)"],
    ["file:///etc/passwd"],
    ["not a url"],
    ["/relative/path"],
    [""],
    [null],
    [undefined],
  ])("rejects unsafe or non-http(s) value %s", (input) => {
    expect(safeExternalUrl(input as string | null | undefined)).toBeNull();
  });
});
