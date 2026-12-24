import type { NextConfig } from "next";
import path from "path";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // pqmail-core lives in ../packages and is linked with a file: dependency
  outputFileTracingRoot: path.join(__dirname, ".."),
  turbopack: { root: path.join(__dirname, "..") },
  transpilePackages: ["pqmail-core"],
};

export default nextConfig;
