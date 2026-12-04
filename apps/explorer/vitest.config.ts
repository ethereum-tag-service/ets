import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: [
      { find: "@", replacement: resolve(__dirname, ".") },
      // Same source file the tsconfig paths entry maps for Next.
      {
        find: "@ethereum-tag-service/contracts/src/deployments",
        replacement: resolve(__dirname, "../../packages/contracts/src/deployments.ts"),
      },
    ],
  },
  test: {
    // The plain-HTML tests parse pages with DOMParser.
    environment: "jsdom",
    include: ["tests/**/*.test.ts"],
  },
});
