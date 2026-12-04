import type { Config } from "tailwindcss";

/**
 * Colours and type shared with Tagscan (apps/explorer/lib/plain/restack.ts).
 * The colour values live in app/globals.css as light-dark() custom properties;
 * these names point at them.
 */
const config: Config = {
  content: ["./app/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "var(--ink)",
        muted: "var(--muted)",
        ground: "var(--ground)",
        shade: "var(--shade)",
        rule: "var(--rule)",
        link: "var(--link)",
        visited: "var(--visited)",
      },
      fontFamily: {
        serif: ["Palatino", '"Palatino Linotype"', "Georgia", "serif"],
        mono: ["ui-monospace", "Menlo", "Consolas", "monospace"],
      },
    },
  },
  plugins: [],
};
export default config;
