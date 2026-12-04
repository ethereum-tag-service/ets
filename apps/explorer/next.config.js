/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ["@ethereum-tag-service/contracts", "@ethereum-tag-service/config"],
  // PLAIN-HTML.md §4 matrix: operator endpoints are `noindex, nofollow`.
  // Robots is not their protection. `/internal/status` is not listed: its
  // route handler sends the header itself, so it has exactly one source
  // (ADR-003, Cutover).
  async headers() {
    const noindex = [{ key: "X-Robots-Tag", value: "noindex, nofollow" }];
    return [{ source: "/api/internal/:path*", headers: noindex }];
  },
};

module.exports = nextConfig;
