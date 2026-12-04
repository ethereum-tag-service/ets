/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async redirects() {
    return [
      {
        source: "/:path((?!api).+)",
        destination: "/",
        permanent: false,
      },
    ];
  },
};

module.exports = nextConfig;
