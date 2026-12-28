import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  ADMIN_ALLOWED_EMAIL,
  ADMIN_SESSION_STORAGE_KEY,
  fetchAdminLeads,
  getValidAdminSession,
  isAllowedAdminEmail,
  markLeadOptedOut,
  requestMagicLink,
  signInWithPassword,
  signOutAdmin,
  type AdminStorageLike,
  type AdminSupabaseConfig,
} from "./admin-auth";

const TEST_CONFIG: AdminSupabaseConfig = {
  url: "https://proj.supabase.co",
  anonKey: "public-anon-key",
};

function createMemoryStorage(): AdminStorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, val) => {
      map.set(key, val);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

describe("admin-auth", () => {
  it("nunca referencia chave privilegiada de servidor no cliente /admin", () => {
    const src = readFileSync(path.resolve(__dirname, "./admin-auth.ts"), "utf8");
    const forbidden = ["SERVICE", "ROLE"].join("_");
    expect(src.toUpperCase()).not.toContain(forbidden);
  });

  it("permite somente alandiogor@gmail.com (case-insensitive e trim)", () => {
    expect(isAllowedAdminEmail(ADMIN_ALLOWED_EMAIL)).toBe(true);
    expect(isAllowedAdminEmail("  AlanDiogoR@Gmail.com ")).toBe(true);
    expect(isAllowedAdminEmail("outro@example.com")).toBe(false);
    expect(isAllowedAdminEmail("")).toBe(false);
    expect(isAllowedAdminEmail(null)).toBe(false);
  });

  it("bloqueia login e magic link de e-mails não autorizados sem chamar fetch", async () => {
    const fetchMock = vi.fn();
    const storage = createMemoryStorage();

    const passRes = await signInWithPassword("invasor@example.com", "123", {
      config: TEST_CONFIG,
      fetch: fetchMock,
      storage,
    });
    expect(passRes.ok).toBe(false);
    if (!passRes.ok) expect(passRes.error).toBe("email_nao_autorizado");

    const otpRes = await requestMagicLink(
      "invasor@example.com",
      "https://example.com/admin/login/",
      { config: TEST_CONFIG, fetch: fetchMock, storage },
    );
    expect(otpRes.ok).toBe(false);
    if (!otpRes.ok) expect(otpRes.error).toBe("email_nao_autorizado");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("descarta sessão se /auth/v1/user retornar e-mail diferente do admin", async () => {
    const storage = createMemoryStorage();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/auth/v1/token?grant_type=password")) {
        return new Response(
          JSON.stringify({
            access_token: "tok-wrong",
            refresh_token: "ref-wrong",
            expires_in: 3600,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/auth/v1/user")) {
        return new Response(
          JSON.stringify({ id: "u-2", email: "outro@example.com" }),
          { status: 200 },
        );
      }
      return new Response(null, { status: 204 });
    });

    const res = await signInWithPassword(ADMIN_ALLOWED_EMAIL, "secret", {
      config: TEST_CONFIG,
      fetch: fetchMock,
      storage,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toBe("email_nao_autorizado");
    expect(storage.getItem(ADMIN_SESSION_STORAGE_KEY)).toBeNull();
  });

  it("autentica admin autorizado, valida sessão, lista leads, marca SAIR e faz logout", async () => {
    const storage = createMemoryStorage();
    const nowMs = 1_700_000_000_000;
    const sampleLead = {
      id: "lead-1",
      nome: "Ana",
      whatsapp_e164: "+5514998765432",
      interesse: "bike",
      consent_at: "2026-12-20T00:00:00.000Z",
      consent_text_version: "vip-v1-2026-11-21",
      utm_source: "instagram",
      utm_medium: "stories",
      utm_campaign: "natal",
      opted_out_at: null,
      created_at: "2026-12-20T00:00:00.000Z",
    };

    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/auth/v1/token?grant_type=password")) {
          return new Response(
            JSON.stringify({
              access_token: "tok-admin",
              refresh_token: "ref-admin",
              expires_in: 3600,
            }),
            { status: 200 },
          );
        }
        if (url.endsWith("/auth/v1/user")) {
          return new Response(
            JSON.stringify({ id: "u-admin", email: ADMIN_ALLOWED_EMAIL }),
            { status: 200 },
          );
        }
        if (url.includes("/rest/v1/vip_leads") && init?.method === "GET") {
          return new Response(JSON.stringify([sampleLead]), { status: 200 });
        }
        if (url.includes("/rest/v1/vip_leads") && init?.method === "PATCH") {
          const body = JSON.parse(String(init.body));
          return new Response(
            JSON.stringify([{ ...sampleLead, opted_out_at: body.opted_out_at }]),
            { status: 200 },
          );
        }
        return new Response(null, { status: 204 });
      },
    );

    const loginRes = await signInWithPassword(ADMIN_ALLOWED_EMAIL, "ok", {
      config: TEST_CONFIG,
      fetch: fetchMock,
      storage,
      now: () => nowMs,
    });
    expect(loginRes.ok).toBe(true);
    if (!loginRes.ok) return;

    const session = await getValidAdminSession({
      config: TEST_CONFIG,
      fetch: fetchMock,
      storage,
      now: () => nowMs + 1000,
    });
    expect(session?.email).toBe(ADMIN_ALLOWED_EMAIL);

    const leadsRes = await fetchAdminLeads(loginRes.data, {
      config: TEST_CONFIG,
      fetch: fetchMock,
    });
    expect(leadsRes.ok).toBe(true);
    if (leadsRes.ok) expect(leadsRes.data).toHaveLength(1);

    const patchRes = await markLeadOptedOut(loginRes.data, "lead-1", {
      config: TEST_CONFIG,
      fetch: fetchMock,
      now: () => nowMs + 5000,
    });
    expect(patchRes.ok).toBe(true);
    if (patchRes.ok) expect(patchRes.data.opted_out_at).not.toBeNull();

    await signOutAdmin(loginRes.data, {
      config: TEST_CONFIG,
      fetch: fetchMock,
      storage,
    });
    expect(storage.getItem(ADMIN_SESSION_STORAGE_KEY)).toBeNull();
  });
});
