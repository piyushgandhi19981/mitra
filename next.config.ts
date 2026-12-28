import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  agentRules: false,
  // Native/WASM packages that must be loaded by Node itself, not bundled.
  serverExternalPackages: [
    "@electric-sql/pglite",
    "@jitl/quickjs-singlefile-cjs-release-sync",
    "quickjs-emscripten-core",
    "mammoth",
    "pdfkit",
    "pg",
  ],
  // Fonts are read from disk when Mitra renders PDF files.
  outputFileTracingIncludes: { "/api/**": ["./assets/fonts/**/*"] },
  outputFileTracingExcludes: { "/**": ["./mobile/**/*", "./tests/**/*", "./docs/**/*", "./.data/**/*"] },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
