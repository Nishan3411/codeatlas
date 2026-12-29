import type { NextConfig } from "next";

// The backend serves the exported files, so production is one process.
const config: NextConfig = {
  output: "export",
  images: { unoptimized: true },
  // `npm run dev` proxies the API to a running backend.
  ...(process.env.NODE_ENV === "development" && {
    output: undefined,
    rewrites: async () => [{ source: "/api/:path*", destination: "http://127.0.0.1:7300/api/:path*" }],
  }),
};

export default config;
