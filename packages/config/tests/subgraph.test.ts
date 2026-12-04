import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  getGraphStudioQueryKey,
  getSubgraphConfig,
  getSubgraphName,
  getSubgraphUrl,
  getTargetSubgraphVersion,
} from "../src/subgraph.js";

describe("subgraph", () => {
  describe("getSubgraphConfig()", () => {
    it("returns local URL without version for local environment", () => {
      const config = getSubgraphConfig("local");
      expect(config.url).toBe("http://localhost:8000/subgraphs/name/ets-local");
      expect(config.isLocal).toBe(true);
      expect(config.versionLabel).toBe("dev");
      expect(config.name).toBe("ets-local");
    });

    it("returns Graph Studio URL with target version for staging", () => {
      const config = getSubgraphConfig("staging");
      expect(config.url).toBe("https://api.studio.thegraph.com/query/87165/ets-base-sepolia-staging/v0.1.5");
      expect(config.isLocal).toBe(false);
      expect(config.versionLabel).toBe("v0.1.5");
    });

    it("returns Graph Studio URL with target version for production", () => {
      const config = getSubgraphConfig("production");
      expect(config.url).toContain("ets-base-production");
      expect(config.url).toContain("/v0.0.28");
      expect(config.url).not.toContain("/version/v0.0.28");
      expect(config.isLocal).toBe(false);
    });

    it("returns same subgraph name for baseSepolia and staging", () => {
      const baseSepoliaConfig = getSubgraphConfig("baseSepolia");
      const stagingConfig = getSubgraphConfig("staging");
      expect(baseSepoliaConfig.name).toBe(stagingConfig.name);
      expect(baseSepoliaConfig.name).toBe("ets-base-sepolia-staging");
    });

    it("uses latest when useLatest option is true", () => {
      const config = getSubgraphConfig("staging", { useLatest: true });
      expect(config.url).toContain("/version/latest");
      expect(config.versionLabel).toBe("latest");
    });

    it("uses explicit version when provided", () => {
      const config = getSubgraphConfig("staging", { version: "0.0.17" });
      expect(config.url).toContain("/v0.0.17");
      expect(config.url).not.toContain("/version/v0.0.17");
      expect(config.versionLabel).toBe("v0.0.17");
    });

    it("strips v prefix from version if accidentally provided", () => {
      const config = getSubgraphConfig("staging", { version: "v0.0.17" });
      expect(config.url).toContain("/v0.0.17");
      expect(config.url).not.toContain("/version/v0.0.17");
      expect(config.versionLabel).toBe("v0.0.17");
      // Should NOT be vv0.0.17
      expect(config.url).not.toContain("vv0.0.17");
    });

    it("allows custom subgraph name override", () => {
      const config = getSubgraphConfig("staging", { subgraphName: "custom-subgraph" });
      expect(config.url).toContain("custom-subgraph");
      expect(config.name).toBe("custom-subgraph");
    });

    it("throws on invalid environment", () => {
      expect(() => getSubgraphConfig("invalid" as any)).toThrow('[getSubgraphConfig] Invalid environment "invalid"');
    });

    it("throws on invalid version format", () => {
      expect(() => getSubgraphConfig("staging", { version: "latest" })).toThrow(
        '[getSubgraphConfig] Invalid version format "latest"',
      );
    });

    it("throws on empty version string", () => {
      expect(() => getSubgraphConfig("staging", { version: "  " })).toThrow(
        "[getSubgraphConfig] Empty version string provided",
      );
    });

    it("throws when both version and useLatest are specified", () => {
      expect(() => getSubgraphConfig("staging", { version: "0.0.17", useLatest: true })).toThrow(
        "Cannot specify both 'version' and 'useLatest'",
      );
    });

    it("ignores version options for local environment", () => {
      const config = getSubgraphConfig("local", { version: "0.0.17" });
      expect(config.versionLabel).toBe("dev");
      expect(config.url).not.toContain("0.0.17");
    });
  });

  describe("getSubgraphUrl()", () => {
    it("returns just the URL string", () => {
      const url = getSubgraphUrl("staging");
      expect(typeof url).toBe("string");
      expect(url).toContain("https://api.studio.thegraph.com");
    });

    it("passes options through correctly", () => {
      const url = getSubgraphUrl("staging", { useLatest: true });
      expect(url).toContain("/version/latest");
    });
  });

  describe("getTargetSubgraphVersion()", () => {
    it("returns target version for staging", () => {
      const version = getTargetSubgraphVersion("staging");
      expect(version).toBe("0.1.5");
    });

    it("returns dev for local", () => {
      const version = getTargetSubgraphVersion("local");
      expect(version).toBe("dev");
    });

    it("throws on invalid environment", () => {
      expect(() => getTargetSubgraphVersion("invalid" as any)).toThrow("Invalid environment");
    });
  });

  describe("getSubgraphName()", () => {
    it("returns correct name for each environment", () => {
      expect(getSubgraphName("local")).toBe("ets-local");
      expect(getSubgraphName("baseSepolia")).toBe("ets-base-sepolia-staging");
      expect(getSubgraphName("staging")).toBe("ets-base-sepolia-staging");
      expect(getSubgraphName("production")).toBe("ets-base-production");
    });
  });

  describe("getGraphStudioQueryKey()", () => {
    it("returns the default query key", () => {
      expect(getGraphStudioQueryKey()).toBe("87165");
    });
  });

  describe("environment variable overrides", () => {
    const originalEnv = { ...process.env };

    beforeEach(() => {
      // Clear relevant env vars
      delete process.env.SUBGRAPH_VERSION_STAGING;
      delete process.env.SUBGRAPH_VERSION_PRODUCTION;
      delete process.env.SUBGRAPH_VERSION_BASE_SEPOLIA;
      delete process.env.GRAPH_STUDIO_QUERY_KEY;
    });

    afterEach(() => {
      // Restore original env
      process.env = { ...originalEnv };
    });

    it("uses SUBGRAPH_VERSION_STAGING when set", () => {
      process.env.SUBGRAPH_VERSION_STAGING = "0.0.99";
      const version = getTargetSubgraphVersion("staging");
      expect(version).toBe("0.0.99");
    });

    it("uses SUBGRAPH_VERSION_PRODUCTION when set", () => {
      process.env.SUBGRAPH_VERSION_PRODUCTION = "0.0.88";
      const version = getTargetSubgraphVersion("production");
      expect(version).toBe("0.0.88");
    });

    it("uses SUBGRAPH_VERSION_BASE_SEPOLIA when set", () => {
      process.env.SUBGRAPH_VERSION_BASE_SEPOLIA = "0.0.77";
      const version = getTargetSubgraphVersion("baseSepolia");
      expect(version).toBe("0.0.77");
    });

    it("strips v prefix from env var override", () => {
      process.env.SUBGRAPH_VERSION_STAGING = "v0.0.99";
      const version = getTargetSubgraphVersion("staging");
      expect(version).toBe("0.0.99");
    });

    it("uses GRAPH_STUDIO_QUERY_KEY when set", () => {
      process.env.GRAPH_STUDIO_QUERY_KEY = "12345";
      const key = getGraphStudioQueryKey();
      expect(key).toBe("12345");
    });

    it("trims whitespace from env var overrides", () => {
      process.env.SUBGRAPH_VERSION_STAGING = "  0.0.99  ";
      const version = getTargetSubgraphVersion("staging");
      expect(version).toBe("0.0.99");
    });

    it("falls back to default when env var is empty", () => {
      process.env.SUBGRAPH_VERSION_STAGING = "";
      const version = getTargetSubgraphVersion("staging");
      expect(version).toBe("0.1.5"); // Default
    });
  });
});
