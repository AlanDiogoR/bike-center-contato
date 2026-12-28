const DEFAULT_SUPABASE_ORIGIN = "https://ojdhepmhyebupavfgrkg.supabase.co";

function resolveSupabaseOrigin() {
  const candidates = [
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_URL,
  ];
  for (const raw of candidates) {
    const trimmed = (raw ?? "").trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:") {
        return parsed.origin;
      }
    } catch {
      // Ignora URL inválida e mantém fallback padrão
    }
  }
  return DEFAULT_SUPABASE_ORIGIN;
}

const SUPABASE_ORIGIN = resolveSupabaseOrigin();

const CSP_ENFORCED = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://www.googletagmanager.com https://connect.facebook.net",
  "frame-src https://challenges.cloudflare.com https://www.googletagmanager.com",
  `connect-src 'self' ${SUPABASE_ORIGIN} https://challenges.cloudflare.com https://www.google-analytics.com https://*.google-analytics.com https://www.facebook.com`,
  "img-src 'self' data: https:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

/**
 * Permissions-Policy restrita. clipboard-write e web-share ficam liberados só
 * para a própria origem: o modal Pix usa navigator.clipboard.writeText e
 * navigator.share.
 */
const PERMISSIONS_POLICY = [
  "accelerometer=()",
  "autoplay=()",
  "camera=()",
  "clipboard-read=()",
  "clipboard-write=(self)",
  "display-capture=()",
  "geolocation=()",
  "gyroscope=()",
  "magnetometer=()",
  "microphone=()",
  "payment=()",
  "usb=()",
  "web-share=(self)",
].join(", ");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  trailingSlash: true,
  env: {
    NEXT_PUBLIC_VIP_ENABLED:
      process.env.VIP_ENABLED === "true" ? "true" : "",
    NEXT_PUBLIC_TURNSTILE_SITE_KEY:
      process.env.TURNSTILE_SITE_KEY ??
      process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ??
      "",
  },
  async redirects() {
    return [
      {
        source: "/favicon.ico",
        destination: "/icon.svg",
        permanent: false,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          { key: "Permissions-Policy", value: PERMISSIONS_POLICY },
          {
            key: "Content-Security-Policy",
            value: CSP_ENFORCED,
          },
        ],
      },
    ];
  },
};

export default nextConfig;
