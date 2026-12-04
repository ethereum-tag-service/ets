// @vitest-environment node
/**
 * The testnet notice (`ets-zpdc.27`, PLAIN-HTML.md §3): on a test network
 * every HTML page states it under the header's descriptor line, `/about`
 * states it once more in its lead, and the Atom subtitle ends with it. On a
 * network whose chain is not a testnet, none of them carries it. Route
 * modules are loaded fresh, the second time with `NETWORK.testnet` false.
 */
import type { TagDetail } from "@/lib/plain/tags";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { META, NOW, activityRecords } from "./helpers/plain-list-subgraph";

vi.setConfig({ testTimeout: 30_000 });

const NOTICE = "Testnet. Data may be reset at any time and has no financial value.";
const NOTICE_HTML = "<p><strong>Testnet.</strong> Data may be reset at any time and has no financial value.</p>";
const DESCRIPTOR =
  '<p><a href="https://sepolia.scan.ets.xyz/"><b>Tagscan</b></a>: the explorer for Ethereum Tag Service, Base Sepolia</p>';

const TAG: TagDetail = {
  id: "2",
  displayVersion: "#ethereum",
  machineName: "ethereum",
  status: "REGISTERED",
  coinAddress: null,
  timestamp: "1795566352",
  mintedAt: "0",
  creatorUser: { id: "0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18" },
  channel: { id: "0x2a847d17a9b144f186775afc3f73966310424629", name: "ETSChannel" },
  minter: null,
  mintChannel: null,
  mintTxHash: null,
  tagAppliedInTaggingRecord: "1",
  tagRemovedFromTaggingRecord: "0",
};

/** The subgraph, keyed by operation name; any other query is answered with `_meta` only. */
function stubSubgraph() {
  const records = activityRecords(3);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const { query } = JSON.parse(String(init.body)) as { query: string };
      const op = /query\s+(\w+)/.exec(query)?.[1] ?? "";
      const data: Record<string, unknown> = { _meta: META };
      if (op === "Home") {
        data.platform = { taggingRecordCount: "3", tagCount: "2", taggerCount: "1", channelCountActive: "1" };
        data.taggingRecords = records;
      }
      if (op === "Activity") data.taggingRecords = records;
      if (op === "Tag") Object.assign(data, { tag: TAG, taggingRecords: [] });
      return Response.json({ data });
    }),
  );
}

/** The routes under test, loaded fresh (after any `vi.doMock`). */
async function loadRoutes() {
  vi.resetModules();
  return {
    home: await import("@/app/route"),
    activity: await import("@/app/activity/route"),
    activityAtom: await import("@/app/activity.atom/route"),
    tag: await import("@/app/tags/[id]/route"),
    about: await import("@/app/about/route"),
    notFound: await import("@/app/[...path]/route"),
  };
}

type Routes = Awaited<ReturnType<typeof loadRoutes>>;

const at = (path: string) => new Request(`http://localhost${path}`);

/** One page of each kind: home, a list, an entity, a 404 and About. */
async function pages(r: Routes): Promise<Record<string, Response>> {
  return {
    home: await r.home.GET(at("/")),
    list: await r.activity.GET(at("/activity")),
    entity: await r.tag.GET(at("/tags/2"), { params: { id: "2" } }),
    notFound: r.notFound.GET(),
    about: await r.about.GET(at("/about")),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW * 1000);
  stubSubgraph();
});

afterEach(() => {
  vi.doUnmock("@/lib/plain/network");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("testnet notice on a test network (Base Sepolia)", () => {
  it("is the line under the header's descriptor on every page kind", async () => {
    const responses = await pages(await loadRoutes());
    expect(responses.entity.status).toBe(200);
    expect(responses.notFound.status).toBe(404);
    for (const [kind, res] of Object.entries(responses)) {
      const html = await res.text();
      expect(html, kind).toContain(`<header>\n${DESCRIPTOR}\n${NOTICE_HTML}\n<nav aria-label="Primary">`);
    }
  });

  it("is stated once more in the About lead", async () => {
    const html = await (await (await loadRoutes()).about.GET(at("/about"))).text();
    const main = html.slice(html.indexOf("<main>"));
    expect(main).toContain(`One deployment serves one network.</p>\n${NOTICE_HTML}\n<h2>Network</h2>`);
    expect(html.split(NOTICE_HTML)).toHaveLength(3);
  });

  it("ends the Atom subtitle", async () => {
    const xml = await (await (await loadRoutes()).activityAtom.GET(at("/activity.atom"))).text();
    expect(xml).toContain(`Indexed to block ${META.block.number}. ${NOTICE}</subtitle>`);
  });
});

describe("no testnet notice when the chain is not a testnet", () => {
  async function mainnetRoutes() {
    vi.doMock("@/lib/plain/network", async (importOriginal) => {
      const actual = await importOriginal<typeof import("@/lib/plain/network")>();
      return { ...actual, NETWORK: { ...actual.NETWORK, testnet: false } };
    });
    return loadRoutes();
  }

  it("leaves it out of every page kind, header and About lead alike", async () => {
    const responses = await pages(await mainnetRoutes());
    expect(responses.entity.status).toBe(200);
    for (const [kind, res] of Object.entries(responses)) {
      const html = await res.text();
      expect(html, kind).toContain(`<header>\n${DESCRIPTOR}\n<nav aria-label="Primary">`);
      expect(html, kind).not.toContain("Testnet.");
    }
  });

  it("leaves it out of the Atom subtitle", async () => {
    const xml = await (await (await mainnetRoutes()).activityAtom.GET(at("/activity.atom"))).text();
    expect(xml).toContain(`Indexed to block ${META.block.number}.</subtitle>`);
    expect(xml).not.toContain("Testnet.");
  });
});
