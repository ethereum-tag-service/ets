/**
 * An in-memory subgraph for the plain-HTML list views (PLAIN-HTML.md §8.5).
 * It answers the declared list query the way graph-node does: `where` with
 * `or`/`and`, `_lt`/`_gt` on the sort field (BigInt order) and on `id`
 * (string order, the subgraph's `ID` ordering, checked live 2026-11-29), and
 * `orderBy` on the sort field with `id` in the same direction as the
 * tie-break.
 *
 * Blind spots:
 * - it does not handle nested filter keys such as `tags_` (a scope filter
 *   is matched as a plain field equality);
 * - it does no GraphQL validation of the query or variables;
 * - it answers any request without variables with `_meta` only.
 * Live checks against the Base Sepolia subgraph cover these: every declared
 * query and both cursor forms were run there (PLAIN-HTML.md §8.6).
 */

import type { ActivityRow } from "@/lib/plain/activity";
import { vi } from "vitest";

export const NOW = 1795903318;

export const META = {
  deployment: "QmVzYYJzDsEt9oBTLirapZrkYX5HY6SZZNtQ2xP5wik5UF",
  hasIndexingErrors: false,
  block: {
    number: 64907247,
    hash: "0x5aa6a89b3d44297c695061c8e5f9bb1cd9f995d9a71bc5b53380926289bcbefb",
    timestamp: NOW - 4,
  },
};

type Row = { id: string };
type Where = Record<string, unknown>;

const get = (row: Row, field: string) => (row as unknown as Record<string, unknown>)[field];

function compare(field: string, a: unknown, b: unknown): number {
  if (field === "id") return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
  const x = BigInt(String(a));
  const y = BigInt(String(b));
  return x < y ? -1 : x > y ? 1 : 0;
}

export function matches(row: Row, where: Where): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (key === "or") return (value as Where[]).some((w) => matches(row, w));
    if (key === "and") return (value as Where[]).every((w) => matches(row, w));
    const m = /^(.*?)(_lt|_gt)?$/.exec(key) as RegExpExecArray;
    const c = compare(m[1], get(row, m[1]), value);
    return m[2] === "_lt" ? c < 0 : m[2] === "_gt" ? c > 0 : c === 0;
  });
}

export function answer<R extends Row>(
  rows: readonly R[],
  sortField: string,
  vars: { first: number; orderDirection: string; where: Where },
): R[] {
  const sign = vars.orderDirection === "desc" ? -1 : 1;
  return rows
    .filter((r) => matches(r, vars.where))
    .sort((a, b) => sign * (compare(sortField, get(a, sortField), get(b, sortField)) || compare("id", a.id, b.id)))
    .slice(0, vars.first);
}

/**
 * `count` tagging records in groups of seven sharing one timestamp. With
 * 130 records, ties straddle both 50-row page boundaries (list positions
 * 46–52 and 95–101). Ids are decimals of mixed length, where string order
 * and numeric order differ.
 */
export function activityRecords(count: number): ActivityRow[] {
  return Array.from({ length: count }, (_, i) => {
    const id = String(1 + ((i * 7919) % 100003));
    const timestamp = String(1795000000 + Math.floor(i / 7) * 60);
    return {
      id,
      txnHash: `0x${i.toString(16).padStart(64, "0")}`,
      recordType: "bookmark",
      timestamp,
      gasCostWei: "6505038000000",
      totalFeeWei: "300000000000000",
      lastOperationId: `0x${i.toString(16).padStart(64, "0")}00000000`,
      tags: [
        { id: "1", displayVersion: "#ountlive", status: "REGISTERED", coinAddress: null },
        {
          id: "2",
          displayVersion: "#ethereum",
          status: "TOKENIZED",
          coinAddress: "0x5ad6f0ad81bb38ddc09edbf7b817c476796e7a88",
        },
      ],
      target: {
        id: String(1000 + (i % 7)),
        targetURI: "https://ethereum.org/en/roadmap/",
        targetDataObservationCount: "0",
        targetDataObservations: [],
        rank2: [],
        rank1: [],
        rank0: [],
      },
      taggerUser: { id: "0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18" },
      channel: { id: "0x2a847d17a9b144f186775afc3f73966310424629", name: "ETSChannel" },
      operations: [
        {
          id: `0x${i.toString(16).padStart(64, "0")}00000000`,
          action: "CREATE",
          blockNumber: String(64000000 + i),
          timestamp,
          transactionHash: `0x${i.toString(16).padStart(64, "0")}`,
        },
      ],
    };
  });
}

/** Stubs `fetch` with the in-memory subgraph; returns the mock to inspect requests. */
export function stubListSubgraph(rows: readonly Row[], field: string, sortField: string) {
  const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
    const { query, variables } = JSON.parse(String(init.body));
    if (!variables) return Response.json({ data: { _meta: META } });
    if (!query.includes(`${field}(`)) throw new Error(`unexpected query ${query}`);
    return Response.json({ data: { [field]: answer(rows, sortField, variables), _meta: META } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
