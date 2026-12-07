import type { NextConfig } from "next";

/**
 * Security headers for the pages. API routes are excluded: /api/proxy sets its
 * own, stricter headers for the third-party bytes it relays.
 */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  // Some media hosts (X's video CDN) reject requests that carry a foreign Referer.
  { key: "Referrer-Policy", value: "no-referrer" },
  // The microphone is for recording a sticker's voice; it is only asked for when Record is tapped.
  { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  },
];

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [{ source: "/((?!api/).*)", headers: securityHeaders }];
  },
};

export default nextConfig;
