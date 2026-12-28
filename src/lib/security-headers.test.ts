import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config.mjs";

type Header = { key: string; value: string };

async function getHeaderRules(): Promise<{ source: string; headers: Header[] }[]> {
  expect(typeof nextConfig.headers).toBe("function");
  return (await nextConfig.headers!()) as {
    source: string;
    headers: Header[];
  }[];
}

async function globalHeaders(): Promise<Record<string, string>> {
  const rules = await getHeaderRules();
  const rule = rules.find((r) => r.source === "/:path*");
  expect(rule).toBeDefined();
  return Object.fromEntries(rule!.headers.map((h) => [h.key, h.value]));
}

describe("cabeçalhos de segurança (next.config.mjs)", () => {
  it("não expõe X-Powered-By", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it("define HSTS, X-Content-Type-Options, X-Frame-Options e Referrer-Policy", async () => {
    const h = await globalHeaders();
    const hsts = h["Strict-Transport-Security"] ?? "";
    const maxAgeMatch = hsts.match(/max-age=(\d+)/);
    expect(Number(maxAgeMatch?.[1] ?? 0)).toBeGreaterThanOrEqual(31_536_000);
    expect(hsts).toContain("includeSubDomains");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["X-Frame-Options"]).toBe("DENY");
    expect(h["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
  });

  it("Permissions-Policy bloqueia recursos sensíveis e libera clipboard-write e web-share só para a origem", async () => {
    const pp = (await globalHeaders())["Permissions-Policy"];
    for (const f of ["camera", "microphone", "geolocation", "payment", "usb"]) {
      expect(pp).toContain(`${f}=()`);
    }
    expect(pp).toContain("clipboard-write=(self)");
    expect(pp).toContain("web-share=(self)");
  });

  it("aplica CSP enforced com Supabase, Turnstile, frame-ancestors 'none' e sem unsafe-eval", async () => {
    const h = await globalHeaders();
    const csp = h["Content-Security-Policy"];
    expect(csp).toBeTruthy();
    expect(h["Content-Security-Policy-Report-Only"]).toBeUndefined();
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("https://ojdhepmhyebupavfgrkg.supabase.co");
    expect(csp).toContain("https://challenges.cloudflare.com");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain("form-action 'self'");
    expect(csp).not.toContain("'unsafe-eval'");
  });

  it("cada cabeçalho aparece uma única vez", async () => {
    const rules = await getHeaderRules();
    const keys = rules.flatMap((r) => r.headers.map((h) => h.key));
    expect(new Set(keys).size).toBe(keys.length);
  });
});
