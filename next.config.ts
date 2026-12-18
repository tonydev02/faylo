import type { NextConfig } from "next";
import { parseAllowedDevOrigins, ALLOWED_DEV_ORIGINS_ENV } from "./src/lib/dev-origins";

// Dev-only: lets other devices (e.g. a Tailscale hostname) load dev assets and the HMR socket.
const allowedDevOrigins = parseAllowedDevOrigins(process.env[ALLOWED_DEV_ORIGINS_ENV]);

const nextConfig: NextConfig = {
  distDir: process.env.FAYLO_BROWSER_TEST === "1" ? ".next-browser" : ".next",
  turbopack: {
    root: process.cwd(),
  },
  ...(allowedDevOrigins ? { allowedDevOrigins } : {}),
};

export default nextConfig;
