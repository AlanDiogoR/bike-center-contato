import { describe, expect, it } from "vitest";
// @ts-expect-error next.config.mjs não tem tipos
import nextConfig from "../../next.config.mjs";

type Header = { key: string; value: string };

async function globalHeaders(): Promise<Record<string, string>> {
  const rules = (await nextConfig.headers()) as {
    source: string;
    headers: Header[];
  }[];
  const rule = rules.find((r) => r.source === "/:path*");
  expect(rule).toBeDefined();
  return Object.fromEntries(rule!.headers.map((h) => [h.key, h.value]));
}

describe("cabeçalhos de segurança (next.config.mjs)", () => {
  it("não expõe X-Powered-By", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it("define X-Frame-Options e Referrer-Policy", async () => {
    const h = await globalHeaders();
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

  it("CSP continua só em modo relatório", async () => {
    const h = await globalHeaders();
    expect(h["Content-Security-Policy-Report-Only"]).toBeTruthy();
    expect(h["Content-Security-Policy"]).toBeUndefined();
  });

  it("cada cabeçalho aparece uma única vez", async () => {
    const rules = (await nextConfig.headers()) as { headers: Header[] }[];
    const keys = rules.flatMap((r) => r.headers.map((h) => h.key));
    expect(new Set(keys).size).toBe(keys.length);
  });
});
