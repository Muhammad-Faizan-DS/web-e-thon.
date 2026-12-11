import type { NextConfig } from "next";

/**
 * Security headers on every response. The CSP is deliberately narrow: it blocks framing (clickjacking on the exam
 * workspace), plugins, <base> hijacking and off-site form posts without restricting scripts, so Next.js, MediaPipe
 * and the camera check keep working. Camera and fullscreen stay allowed for this site only (the exam uses both).
 */
const securityHeaders = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), fullscreen=(self), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  outputFileTracingRoot: __dirname,
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  // The integration test suite builds into its own folder so it never clobbers a running dev server.
  distDir: process.env.SECUREEXAM_ISOLATED_BUILD === "1" ? ".next-check" : ".next",
  // cacheComponents stays off: the server pages read the session and database per request.
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
