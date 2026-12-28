import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const CF_TEST_SITE_KEY = "1x00000000000000000000AA";

async function loadNextConfig() {
  vi.resetModules();
  const mod = await import("../../next.config.mjs");
  return mod.default;
}

describe("next.config.mjs — exposição de variáveis de ambiente", () => {
  const trackedKeys = [
    "VIP_ENABLED",
    "TURNSTILE_SITE_KEY",
    "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
    "TURNSTILE_SECRET",
    "SUPABASE_SERVICE_ROLE_KEY",
    "VIP_RATE_SALT",
  ] as const;

  let snapshot: Record<string, string | undefined>;

  beforeEach(() => {
    snapshot = {};
    for (const key of trackedKeys) {
      snapshot[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of trackedKeys) {
      const value = snapshot[key];
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    vi.resetModules();
  });

  it("expõe NEXT_PUBLIC_TURNSTILE_SITE_KEY mesmo com VIP_ENABLED=false", async () => {
    process.env.VIP_ENABLED = "false";
    process.env.TURNSTILE_SITE_KEY = CF_TEST_SITE_KEY;

    const config = await loadNextConfig();
    expect(config.env?.NEXT_PUBLIC_VIP_ENABLED).toBe("");
    expect(config.env?.NEXT_PUBLIC_TURNSTILE_SITE_KEY).toBe(CF_TEST_SITE_KEY);
  });

  it("expõe NEXT_PUBLIC_TURNSTILE_SITE_KEY mesmo quando VIP_ENABLED não está definida", async () => {
    process.env.TURNSTILE_SITE_KEY = CF_TEST_SITE_KEY;

    const config = await loadNextConfig();
    expect(config.env?.NEXT_PUBLIC_VIP_ENABLED).toBe("");
    expect(config.env?.NEXT_PUBLIC_TURNSTILE_SITE_KEY).toBe(CF_TEST_SITE_KEY);
  });

  it("expõe ambos quando VIP_ENABLED=true", async () => {
    process.env.VIP_ENABLED = "true";
    process.env.TURNSTILE_SITE_KEY = CF_TEST_SITE_KEY;

    const config = await loadNextConfig();
    expect(config.env?.NEXT_PUBLIC_VIP_ENABLED).toBe("true");
    expect(config.env?.NEXT_PUBLIC_TURNSTILE_SITE_KEY).toBe(CF_TEST_SITE_KEY);
  });

  it("usa string vazia quando nenhuma site key está definida", async () => {
    const config = await loadNextConfig();
    expect(config.env?.NEXT_PUBLIC_TURNSTILE_SITE_KEY).toBe("");
  });

  it("nunca expõe segredos de servidor em env", async () => {
    process.env.VIP_ENABLED = "false";
    process.env.TURNSTILE_SITE_KEY = CF_TEST_SITE_KEY;
    process.env.TURNSTILE_SECRET = "secret-turnstile";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "secret-service-role";
    process.env.VIP_RATE_SALT = "secret-rate-salt";

    const config = await loadNextConfig();
    const envKeys = Object.keys(config.env ?? {});
    expect(envKeys).not.toContain("TURNSTILE_SECRET");
    expect(envKeys).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(envKeys).not.toContain("VIP_RATE_SALT");
    expect(JSON.stringify(config.env ?? {})).not.toContain("secret-");
  });
});
