// @vitest-environment node
/**
 * Declared queries (PLAIN-HTML.md §8.6): the code and the spec's blocks are
 * one text, every query selects `_meta` (§3), and the observation windows
 * are those of lib/subgraph.ts.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { META_SELECTION } from "@/lib/plain/meta";
import { DECLARED_DETAILS, DECLARED_HOME, DECLARED_LISTS, HOME_RECORDS } from "@/lib/plain/queries";
import { OBSERVATION_CARD_WINDOW, OBSERVATION_DISPLAY_FIELDS, OBSERVATION_RANK_WINDOW } from "@/lib/subgraph";
import { describe, expect, it } from "vitest";

const DOC = readFileSync(resolve(__dirname, "../../../docs/design/PLAIN-HTML.md"), "utf8");
const SECTION = DOC.slice(DOC.indexOf("### 8.6 Declared queries"), DOC.indexOf("## 9. Phones"));
const DOC_QUERIES = [...SECTION.matchAll(/```graphql\n([\s\S]*?)```/g)].map((m) => m[1]);
const squash = (s: string) => s.replace(/\s+/g, " ").trim();

describe("declared queries", () => {
  it("§8.6 records each list's query exactly, in list order, then each detail page's, then Home's", () => {
    const declared = [...Object.values(DECLARED_LISTS), ...Object.values(DECLARED_DETAILS), DECLARED_HOME];
    expect(DOC_QUERIES).toHaveLength(declared.length);
    declared.forEach((d, i) => expect(squash(DOC_QUERIES[i])).toBe(squash(d.query)));
  });

  it.each(Object.entries(DECLARED_DETAILS))(
    "detail %s selects _meta, its entity by id and the list windows",
    (_n, d) => {
      expect(d.query).toContain(META_SELECTION);
      expect(d.query).toContain(`${d.field}(id: $id)`);
      expect(d.query).toContain(`targetDataObservations(first: ${OBSERVATION_CARD_WINDOW},`);
      const fragment = /fragment ObsFields on TargetDataObservation \{([^}]*)\}/.exec(d.query)?.[1] ?? "";
      expect(squash(fragment)).toBe(squash(OBSERVATION_DISPLAY_FIELDS));
    },
  );

  it.each(Object.entries(DECLARED_LISTS))("%s selects _meta and orders by its sort field", (_name, list) => {
    expect(list.query).toContain(META_SELECTION);
    expect(list.query).toContain(
      `${list.field}(first: $first, where: $where, orderBy: ${list.sortField}, orderDirection: $orderDirection)`,
    );
  });

  it("Home selects the Platform totals, the Activity records selection and _meta, latest first", () => {
    expect(DECLARED_HOME.query).toContain(META_SELECTION);
    expect(DECLARED_HOME.query).toContain('platform(id: "ETSPlatform")');
    const records = (q: string) => q.slice(q.indexOf("taggingRecords("), q.indexOf("_meta"));
    expect(records(DECLARED_HOME.query)).toBe(records(DECLARED_LISTS.activity.query));
    expect(DECLARED_HOME.variables).toEqual({ first: HOME_RECORDS, orderDirection: "desc", where: {} });
  });

  it("uses lib/subgraph.ts observation windows and display fields", () => {
    for (const list of [DECLARED_LISTS.activity, DECLARED_LISTS.targets]) {
      expect(list.query).toContain(`targetDataObservations(first: ${OBSERVATION_CARD_WINDOW},`);
      for (const rank of [2, 1, 0]) {
        expect(list.query).toContain(
          `rank${rank}: targetDataObservations(where: { classification: VALID, attributionRank: ${rank} }, first: ${OBSERVATION_RANK_WINDOW},`,
        );
      }
      const fragment = /fragment ObsFields on TargetDataObservation \{([^}]*)\}/.exec(list.query)?.[1] ?? "";
      expect(squash(fragment)).toBe(squash(OBSERVATION_DISPLAY_FIELDS));
    }
  });
});
