import type { NextConfig } from "next";
import { IMAGE_HOSTS } from "./lib/img";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: IMAGE_HOSTS.map((hostname) => ({ protocol: "https" as const, hostname })),
    // Photos rarely change once uploaded (new uploads get new file names).
    minimumCacheTTL: 2678400,
  },
};

export default nextConfig;
