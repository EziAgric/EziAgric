/** @type {import('next').NextConfig} */
const isDev = process.env.NODE_ENV !== "production";
const apiOrigin = process.env.NEXT_PUBLIC_API_BASE_URL ?? "";
// The API client reads NEXT_PUBLIC_API_URL, and signed transactions are
// submitted to the Soroban RPC straight from the browser.
const connectOrigins = [process.env.NEXT_PUBLIC_API_URL, process.env.NEXT_PUBLIC_RPC_URL];

// Next.js App Router emits inline bootstrap scripts and styles, so 'unsafe-inline'
// stays until a nonce-based policy is added via middleware (shortcut: no nonces, upgrade to nonce CSP).
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  // Evidence videos are played from the IPFS gateway the backend is configured with.
  "media-src 'self' blob: https:",
  ["connect-src 'self'", apiOrigin, ...connectOrigins, isDev ? "ws: wss:" : ""].filter(Boolean).join(" "),
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig = {
  // Emit a self-contained server bundle for the slim Docker runtime stage.
  output: "standalone",
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [{ key: "Content-Security-Policy", value: contentSecurityPolicy }],
      },
    ];
  },
};

export default nextConfig;
