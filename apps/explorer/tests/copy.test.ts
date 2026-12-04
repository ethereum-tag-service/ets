import {
  type TermSlug,
  emptyStates,
  getEmptyState,
  getPanel,
  getSibling,
  getTerm,
  listTerms,
  panels,
  siblingExplainers,
  terms,
} from "@/lib/copy";
import { describe, expect, it } from "vitest";

const knownTermSlug: TermSlug = "tag";
// @ts-expect-error Non-existent term slugs must not be assignable.
const unknownTermSlug: TermSlug = "not-a-term";
void knownTermSlug;
void unknownTermSlug;

describe("copy lookups", () => {
  it("returns a term entry for a known slug", () => {
    expect(getTerm("tag")).toEqual(terms.tag);
  });

  it("returns null for an unknown term slug", () => {
    expect(getTerm("not-a-term")).toBeNull();
  });

  it("returns a panel entry for a known key", () => {
    expect(getPanel("dashboard-activity")).toEqual(panels["dashboard-activity"]);
  });

  it("returns null for an unknown panel key", () => {
    expect(getPanel("missing-panel")).toBeNull();
  });

  it("returns an empty-state entry for a known key", () => {
    expect(getEmptyState("activity-empty")).toEqual(emptyStates["activity-empty"]);
  });

  it("returns null for an unknown empty-state key", () => {
    expect(getEmptyState("missing-empty-state")).toBeNull();
  });

  it("returns a sibling explainer for a known key", () => {
    expect(getSibling("target-card-onchain")).toEqual(siblingExplainers["target-card-onchain"]);
  });

  it("returns null for an unknown sibling explainer key", () => {
    expect(getSibling("missing-sibling")).toBeNull();
  });

  it("lists all term entries", () => {
    expect(listTerms()).toHaveLength(24);
    expect(listTerms()).toHaveLength(Object.keys(terms).length);
    expect(listTerms()).toEqual(expect.arrayContaining(Object.values(terms)));
  });

  it("resolves every registered key", () => {
    for (const slug of Object.keys(terms)) {
      expect(getTerm(slug)?.slug).toBe(slug);
    }
    for (const key of Object.keys(panels)) {
      expect(getPanel(key)?.key).toBe(key);
    }
    for (const key of Object.keys(emptyStates)) {
      expect(getEmptyState(key)?.key).toBe(key);
    }
    for (const key of Object.keys(siblingExplainers)) {
      expect(getSibling(key)?.key).toBe(key);
    }
  });
});
