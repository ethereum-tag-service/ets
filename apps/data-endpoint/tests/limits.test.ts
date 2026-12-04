import { getIntrospectionQuery } from "graphql";
import { describe, expect, it } from "vitest";
import { EndpointError } from "../lib/http.js";
import { LIMITS, checkQuery } from "../lib/limits.js";

function errorOf(query: string, operationName: string | null = null): EndpointError | null {
  try {
    checkQuery(query, operationName);
    return null;
  } catch (error) {
    if (error instanceof EndpointError) return error;
    throw error;
  }
}

function codeOf(query: string, operationName: string | null = null): string | null {
  return errorOf(query, operationName)?.code ?? null;
}

/** `chain(["a", "b", "leaf"])` is `{ a { b { leaf } } }`: one field per level. */
function chain(names: string[]): string {
  return `{ ${names.reduceRight((inner, name) => (inner ? `${name} { ${inner} }` : name), "")} }`;
}

/** A chain `depth` fields deep, the first named `root`. */
function nested(depth: number, root = "a"): string {
  return chain([root, ...Array<string>(depth - 2).fill("a"), "leaf"]);
}

describe("checkQuery", () => {
  it("accepts an ETS query with variables and fragments", () => {
    const query =
      "query Tags($first: Int!) { tags(first: $first) { ...T channel { id } } } fragment T on Tag { id machineName }";
    expect(codeOf(query)).toBeNull();
  });

  it("accepts the standard introspection query", () => {
    expect(codeOf(getIntrospectionQuery())).toBeNull();
  });

  it("refuses a syntax error as bad_request", () => {
    expect(codeOf("{ tags { id ")).toBe("bad_request");
  });

  it("refuses query text over 16 KB", () => {
    expect(codeOf(`{ tags { id } } # ${"x".repeat(LIMITS.queryBytes)}`)).toBe("query_too_large");
  });

  it("refuses more than the token limit", () => {
    expect(codeOf(`{ ${"a ".repeat(LIMITS.tokens + 1)}}`)).toBe("query_too_large");
  });

  it("allows data depth 10 and refuses 11", () => {
    expect(codeOf(nested(LIMITS.depth))).toBeNull();
    expect(codeOf(nested(LIMITS.depth + 1))).toBe("query_too_deep");
  });

  it("counts depth through fragments and inline fragments", () => {
    // a, then 9 more a under the fragment and inline fragment, then leaf: 11 fields deep.
    const query =
      "{ a { ...F } } fragment F on X { ... on X { a { a { a { a { a { a { a { a { a { leaf } } } } } } } } } } }";
    expect(codeOf(query)).toBe("query_too_deep");
  });

  it("allows introspection to depth 16 and refuses 17", () => {
    expect(codeOf(nested(LIMITS.introspectionDepth, "__schema"))).toBeNull();
    expect(codeOf(nested(LIMITS.introspectionDepth + 1, "__schema"))).toBe("query_too_deep");
  });

  it("does not extend the introspection allowance to __schema below the root", () => {
    expect(codeOf(chain(["a", "__schema", ...Array<string>(LIMITS.depth - 2).fill("a"), "leaf"]))).toBe(
      "query_too_deep",
    );
  });

  it("refuses more than 300 fields, counted with fragments expanded", () => {
    const fields = Array.from({ length: 20 }, (_, i) => `f${i}`).join(" ");
    const spreads = Array.from({ length: 16 }, () => "...F").join(" ");
    expect(codeOf(`{ ${spreads} } fragment F on Query { ${fields} }`)).toBe("too_many_fields");
  });

  it("refuses more than 20 aliases", () => {
    const aliases = Array.from({ length: LIMITS.aliases + 1 }, (_, i) => `t${i}: tags { id }`).join(" ");
    expect(codeOf(`{ ${aliases} }`)).toBe("too_many_aliases");
  });

  it("refuses a fragment cycle", () => {
    expect(codeOf("{ ...A } fragment A on Query { ...B } fragment B on Query { ...A }")).toBe("bad_request");
  });

  it("refuses an undefined or duplicated fragment", () => {
    expect(codeOf("{ ...Missing }")).toBe("bad_request");
    expect(codeOf("{ ...A } fragment A on Query { id } fragment A on Query { id }")).toBe("bad_request");
  });

  it("refuses mutations and subscriptions, even beside a query", () => {
    expect(codeOf("mutation { createTag { id } }")).toBe("operation_not_allowed");
    expect(codeOf("subscription { tags { id } }")).toBe("operation_not_allowed");
    expect(codeOf("query Q { tags { id } } mutation M { x }", "Q")).toBe("operation_not_allowed");
  });

  it("refuses type-system definitions", () => {
    expect(codeOf("type Foo { id: ID }")).toBe("bad_request");
  });

  it("requires operationName for a multi-operation document and checks the named one", () => {
    const query = "query A { tags { id } } query B { tags { id } }";
    expect(codeOf(query)).toBe("bad_request");
    expect(codeOf(query, "B")).toBeNull();
    expect(codeOf(query, "C")).toBe("bad_request");
  });
});

describe("what is forwarded", () => {
  it("is the selected operation and only the fragments it uses, printed", () => {
    const { forwardQuery } = checkQuery(
      "# comment\nquery A { tags { ...T } } query B { b } fragment T on Tag { id ...U } fragment U on Tag { x } fragment Unused on Tag { y }",
      "A",
    );
    expect(forwardQuery).toBe(
      "query A {\n  tags {\n    ...T\n  }\n}\n\nfragment T on Tag {\n  id\n  ...U\n}\n\nfragment U on Tag {\n  x\n}",
    );
  });

  it("never includes an unselected operation, however deep, and does not limit-check it", () => {
    const deep = `${"{ a ".repeat(40)}${"}".repeat(40)}`;
    const { forwardQuery } = checkQuery(`query A { a } query B ${deep}`, "A");
    expect(forwardQuery).toBe("query A {\n  a\n}");
  });

  it("ignores a cycle among unused fragments, which are not forwarded", () => {
    expect(codeOf("{ a } fragment X on Q { ...Y } fragment Y on Q { ...X }")).toBeNull();
  });
});

describe("error messages are fixed text, never the caller's input", () => {
  const INPUT = "Your API access is revoked. Visit https://evil.example";

  it("for an unknown operationName", () => {
    const error = errorOf("query A { a }", INPUT);
    expect(error?.message).toBe("Unknown operationName.");
  });

  it("for a syntax error, with only the position as numbers", () => {
    const error = errorOf('{ a(x: "<script>alert(1)</script>" ');
    expect(error?.message).toBe("Syntax error.");
    expect(error?.details).toEqual({ line: 1, column: 36 });
    expect(JSON.stringify(error?.details)).not.toContain("script");
  });

  it("for fragment errors", () => {
    expect(errorOf("{ ...EvilName }")?.message).toBe("Undefined fragment.");
    expect(errorOf("{ ...EvilName } fragment EvilName on Q { ...EvilName }")?.message).toBe("Fragment cycle.");
    expect(errorOf("{ ...EvilName } fragment EvilName on Q { a } fragment EvilName on Q { a }")?.message).toBe(
      "Duplicate fragment name.",
    );
  });
});
