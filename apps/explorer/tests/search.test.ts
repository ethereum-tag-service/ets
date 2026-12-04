/**
 * Nav search resolver routing. The subgraph module is mocked so each input
 * shape is checked against the branch it should take — in particular that
 * bare hosts reach the targetURI lookup (blocking regression) and that a
 * bare-host miss falls through to the free-text path.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const findTargetsByUri = vi.fn();
const searchTargetsFulltext = vi.fn();
const fetchChannels = vi.fn();
const query = vi.fn();

vi.mock("@/lib/subgraph", () => ({
  findTargetsByUri,
  searchTargetsFulltext,
  fetchChannels,
  query,
}));

async function resolve(raw: string) {
  const { resolveSearch } = await import("@/lib/search");
  return resolveSearch(raw);
}

const exactTarget = (id: string) => ({ exact: [{ id, targetURI: "u" }], partial: [] });
const noTarget = { exact: [], partial: [] };

afterEach(() => {
  vi.clearAllMocks();
  fetchChannels.mockResolvedValue([]);
  searchTargetsFulltext.mockResolvedValue({ observations: [], targets: [] });
});

describe("resolveSearch routing", () => {
  it("routes a numeric query to the tag page without touching the subgraph", async () => {
    expect(await resolve("42")).toEqual({ href: "/tags/42" });
    expect(query).not.toHaveBeenCalled();
  });

  it("routes a bare host through the targetURI lookup", async () => {
    findTargetsByUri.mockResolvedValue(exactTarget("999"));
    expect(await resolve("example.com")).toEqual({ href: "/targets/999" });
    expect(findTargetsByUri).toHaveBeenCalledWith("example.com", 1);
  });

  it("routes a bare host with a path through the targetURI lookup", async () => {
    findTargetsByUri.mockResolvedValue(exactTarget("1000"));
    expect(await resolve("example.com/post/1")).toEqual({ href: "/targets/1000" });
    expect(findTargetsByUri).toHaveBeenCalledWith("example.com/post/1", 1);
  });

  it("takes a substring URI match when no URI is exact", async () => {
    findTargetsByUri.mockResolvedValue({ exact: [], partial: [{ id: "1001", targetURI: "https://example.com/a" }] });
    expect(await resolve("https://example.com")).toEqual({ href: "/targets/1001" });
  });

  it("falls through to free text when a bare host misses the targetURI lookup", async () => {
    findTargetsByUri.mockResolvedValue(noTarget);
    query.mockResolvedValue({ tags: [] });
    searchTargetsFulltext.mockResolvedValue({
      observations: [{ target: { id: "555", targetURI: "u" } }],
      targets: [],
    });
    // "vitalik.eth" matches the bare-host pattern but is not an indexed URI;
    // it should still reach fulltext and resolve there.
    expect(await resolve("vitalik.eth")).toEqual({ href: "/targets/555" });
    expect(searchTargetsFulltext).toHaveBeenCalled();
  });

  it("routes a scheme-shaped URI through the targetURI lookup", async () => {
    findTargetsByUri.mockResolvedValue(exactTarget("777"));
    expect(await resolve("https://example.com/x")).toEqual({ href: "/targets/777" });
    expect(findTargetsByUri).toHaveBeenCalledWith("https://example.com/x", 1);
  });

  it("states a scheme-shaped miss without falling through", async () => {
    findTargetsByUri.mockResolvedValue(noTarget);
    expect(await resolve("https://nowhere.example")).toEqual({ error: "No target indexed for that URI." });
    expect(searchTargetsFulltext).not.toHaveBeenCalled();
  });

  it("prefers the channel over the user at one address", async () => {
    const a = "0x00000000000000000000000000000000000000aa";
    query.mockResolvedValue({ channel: { id: a, name: "c" }, user: { id: a } });
    expect(await resolve(a.toUpperCase().replace("0X", "0x"))).toEqual({ href: `/channels/${a}` });
  });

  it("prefers a channel name over a tag of the same name", async () => {
    fetchChannels.mockResolvedValue([{ id: "0xc", name: "Launch" }]);
    query.mockResolvedValue({ tags: [{ id: "9", displayVersion: "#launch", status: null, coinAddress: null }] });
    expect(await resolve("#launch")).toEqual({ href: "/channels/0xc" });
    expect(query).not.toHaveBeenCalled();
  });

  it("resolves free text to a target via observation fulltext", async () => {
    query.mockResolvedValue({ tags: [] });
    searchTargetsFulltext.mockResolvedValue({
      observations: [{ target: { id: "222", targetURI: "u" } }],
      targets: [],
    });
    const res = await resolve("launch cast");
    expect(res).toEqual({ href: "/targets/222" });
    expect(searchTargetsFulltext).toHaveBeenCalledWith("launch & cast", 1);
  });

  it("states a failed subgraph read", async () => {
    query.mockRejectedValue(new Error("boom"));
    expect(await resolve("anything")).toEqual({ error: "Search failed — check the subgraph connection." });
  });
});
