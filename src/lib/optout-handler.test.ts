import { describe, expect, it, vi } from "vitest";
import { OPTOUT_NEUTRAL_MESSAGE, TURNSTILE_OPTOUT_ACTION } from "./vip";
import {
  DEFAULT_VIP_ALLOWED_HOST,
  TURNSTILE_SITEVERIFY_URL,
  type VipRateStore,
} from "./vip-handler";
import { OPTOUT_MAX_BODY_BYTES, handleOptOut } from "./optout-handler";

const CF_TEST_SECRET_PASS = "1x0000000000000000000000000000000AA";
const CF_TEST_SECRET_FAIL = "2x0000000000000000000000000000000AA";

function createBaseEnv(overrides: Record<string, string | undefined> = {}) {
  return {
    VIP_ENABLED: "false", // /api/sair deve funcionar mesmo com VIP_ENABLED=false
    TURNSTILE_SECRET: CF_TEST_SECRET_PASS,
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
    VIP_RATE_SALT: "test-rate-salt-2026",
    ...overrides,
  };
}

function createMemoryRateStore() {
  const map = new Map<string, unknown>();
  const store: VipRateStore & { map: Map<string, unknown> } = {
    map,
    get: vi.fn(async (key: string) => map.get(key) ?? null),
    setJSON: vi.fn(async (key: string, data: unknown) => {
      map.set(key, data);
    }),
    set: vi.fn(async (key: string, data: string) => {
      map.set(key, JSON.parse(data));
    }),
  };
  return store;
}

function makePostRequest(
  body: unknown,
  headers: Record<string, string> = {},
): Request {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  return new Request("https://contatobikecenter.netlify.app/api/sair", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: `https://${DEFAULT_VIP_ALLOWED_HOST}`,
      "x-nf-client-connection-ip": "203.0.113.55",
      ...headers,
    },
    body: raw,
  });
}

function createMockFetch(options?: {
  turnstileSuccess?: boolean;
  turnstileHostname?: string;
  turnstileAction?: string;
  supabaseStatus?: number;
}) {
  const turnstileSuccess = options?.turnstileSuccess ?? true;
  const turnstileHostname =
    options?.turnstileHostname ?? DEFAULT_VIP_ALLOWED_HOST;
  const turnstileAction = options?.turnstileAction ?? TURNSTILE_OPTOUT_ACTION;
  const supabaseStatus = options?.supabaseStatus ?? 204;

  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url === TURNSTILE_SITEVERIFY_URL) {
      const params = new URLSearchParams(String(init?.body ?? ""));
      const pass =
        params.get("secret") === CF_TEST_SECRET_FAIL ? false : turnstileSuccess;
      return new Response(
        JSON.stringify({
          success: pass,
          hostname: turnstileHostname,
          action: turnstileAction,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.endsWith("/rest/v1/rpc/vip_lead_opt_out")) {
      return new Response(null, { status: supabaseStatus });
    }

    throw new Error(`URL inesperada no mock de fetch: ${url}`);
  });
}

describe("handleOptOut (/api/sair)", () => {
  it("retorna 503 sem ler o corpo quando faltam envs obrigatórias de servidor", async () => {
    const fetchMock = createMockFetch();
    const rateStore = createMemoryRateStore();
    let bodyRead = false;
    const req = {
      method: "POST",
      headers: new Headers({ "Content-Type": "application/json" }),
      text: async () => {
        bodyRead = true;
        return JSON.stringify({ whatsapp: "(14) 99166-7793" });
      },
    } as unknown as Request;

    const res = await handleOptOut(req, {
      env: createBaseEnv({ SUPABASE_SERVICE_ROLE_KEY: "" }),
      fetch: fetchMock,
      rateStore,
    });

    expect(res.status).toBe(503);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(await res.json()).toEqual({ ok: false, error: "indisponivel" });
    expect(bodyRead).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rateStore.get).not.toHaveBeenCalled();
  });

  it("rejeita método != POST (405), origem inválida (403) e Content-Type/tamanho/JSON inválidos (400)", async () => {
    const fetchMock = createMockFetch();
    const rateStore = createMemoryRateStore();
    const env = createBaseEnv();

    const getRes = await handleOptOut(
      new Request("https://contatobikecenter.netlify.app/api/sair", {
        method: "GET",
      }),
      { env, fetch: fetchMock, rateStore },
    );
    expect(getRes.status).toBe(405);
    expect(getRes.headers.get("Allow")).toBe("POST");

    const originRes = await handleOptOut(
      makePostRequest(
        { whatsapp: "(14) 99166-7793", turnstile_token: "ok" },
        { Origin: "https://evil.example.org" },
      ),
      { env, fetch: fetchMock, rateStore },
    );
    expect(originRes.status).toBe(403);
    expect(await originRes.json()).toEqual({ ok: false, error: "origem" });

    const textRes = await handleOptOut(
      makePostRequest("plain", { "Content-Type": "text/plain" }),
      { env, fetch: fetchMock, rateStore },
    );
    expect(textRes.status).toBe(400);

    const hugeRes = await handleOptOut(
      makePostRequest({
        whatsapp: "(14) 99166-7793",
        turnstile_token: "x".repeat(OPTOUT_MAX_BODY_BYTES + 100),
      }),
      { env, fetch: fetchMock, rateStore },
    );
    expect(hugeRes.status).toBe(400);

    const badJsonRes = await handleOptOut(makePostRequest("{invalid"), {
      env,
      fetch: fetchMock,
      rateStore,
    });
    expect(badJsonRes.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("honeypot preenchido devolve resposta neutra sem chamar rateStore, Turnstile ou Supabase", async () => {
    const fetchMock = createMockFetch();
    const rateStore = createMemoryRateStore();

    const res = await handleOptOut(
      makePostRequest({
        whatsapp: "(14) 99166-7793",
        turnstile_token: "tok",
        empresa: "Bot Inc",
      }),
      { env: createBaseEnv(), fetch: fetchMock, rateStore },
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      message: OPTOUT_NEUTRAL_MESSAGE,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rateStore.get).not.toHaveBeenCalled();
  });

  it("exige x-nf-client-connection-ip e aplica rate limit 5/10min com hash sem IP em claro", async () => {
    const fetchMock = createMockFetch();
    const rateStore = createMemoryRateStore();
    const env = createBaseEnv();

    const noIpRes = await handleOptOut(
      new Request("https://contatobikecenter.netlify.app/api/sair", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: `https://${DEFAULT_VIP_ALLOWED_HOST}`,
        },
        body: JSON.stringify({
          whatsapp: "(14) 99166-7793",
          turnstile_token: "tok",
        }),
      }),
      { env, fetch: fetchMock, rateStore },
    );
    expect(noIpRes.status).toBe(503);

    const ip = "203.0.113.88";
    let now = 1_700_000_000_000;
    for (let i = 0; i < 5; i++) {
      now += 1000;
      const res = await handleOptOut(
        makePostRequest(
          { whatsapp: "(14) 99166-7793", turnstile_token: "tok" },
          { "x-nf-client-connection-ip": ip },
        ),
        { env, fetch: fetchMock, rateStore, now: () => now },
      );
      expect(res.status).toBe(200);
    }

    const keys = Array.from(rateStore.map.keys());
    expect(keys[0]).toMatch(/^ip:[a-f0-9]{64}$/);
    expect(keys[0]).not.toContain(ip);

    now += 1000;
    const blocked = await handleOptOut(
      makePostRequest(
        { whatsapp: "(14) 99166-7793", turnstile_token: "tok" },
        { "x-nf-client-connection-ip": ip },
      ),
      { env, fetch: fetchMock, rateStore, now: () => now },
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);

    const brokenStore: VipRateStore = {
      get: vi.fn(async () => {
        throw new Error("store down");
      }),
    };
    const failClosed = await handleOptOut(
      makePostRequest(
        { whatsapp: "(14) 99166-7793", turnstile_token: "tok" },
        { "x-nf-client-connection-ip": ip },
      ),
      { env, fetch: fetchMock, rateStore: brokenStore, now: () => now },
    );
    expect(failClosed.status).toBe(503);
  });

  it("valida Turnstile (action vip_optout e hostname), telefone e retorna resposta neutra idêntica", async () => {
    const rateStore = createMemoryRateStore();
    const env = createBaseEnv();

    const wrongActionFetch = createMockFetch({ turnstileAction: "vip_signup" });
    const resWrongAction = await handleOptOut(
      makePostRequest({ whatsapp: "(14) 99166-7793", turnstile_token: "tok" }),
      { env, fetch: wrongActionFetch, rateStore },
    );
    expect(resWrongAction.status).toBe(403);
    expect(await resWrongAction.json()).toEqual({
      ok: false,
      error: "captcha",
    });

    const failFetch = createMockFetch({ turnstileSuccess: false });
    const resFail = await handleOptOut(
      makePostRequest({ whatsapp: "(14) 99166-7793", turnstile_token: "tok" }),
      {
        env: createBaseEnv({ TURNSTILE_SECRET: CF_TEST_SECRET_FAIL }),
        fetch: failFetch,
        rateStore,
      },
    );
    expect(resFail.status).toBe(403);

    const okFetch = createMockFetch();
    const resInvalidPhone = await handleOptOut(
      makePostRequest({ whatsapp: "123", turnstile_token: "tok" }),
      { env, fetch: okFetch, rateStore },
    );
    expect(resInvalidPhone.status).toBe(400);

    const resOk1 = await handleOptOut(
      makePostRequest({ whatsapp: "(14) 99166-7793", turnstile_token: "tok" }),
      { env, fetch: okFetch, rateStore },
    );
    const resOk2 = await handleOptOut(
      makePostRequest({ whatsapp: "(14) 99999-0000", turnstile_token: "tok" }),
      { env, fetch: okFetch, rateStore },
    );

    expect(resOk1.status).toBe(200);
    expect(resOk2.status).toBe(200);
    const json1 = await resOk1.json();
    const json2 = await resOk2.json();
    expect(json1).toEqual({ ok: true, message: OPTOUT_NEUTRAL_MESSAGE });
    expect(json2).toEqual(json1);

    // Verifica que a RPC foi chamada com service_role e número normalizado
    const rpcCall = okFetch.mock.calls.find((call) =>
      String(call[0]).endsWith("/rest/v1/rpc/vip_lead_opt_out"),
    );
    expect(rpcCall).toBeDefined();
    expect((rpcCall![1]?.headers as Record<string, string>).apikey).toBe(
      "test-service-role-key",
    );
    expect(JSON.parse(String(rpcCall![1]?.body))).toEqual({
      p_whatsapp_e164: "+5514991667793",
    });
  });

  it("retorna 502 quando a RPC falha sem vazar detalhes internos", async () => {
    const rateStore = createMemoryRateStore();
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchErr = createMockFetch({ supabaseStatus: 500 });

    const res = await handleOptOut(
      makePostRequest({ whatsapp: "(14) 99166-7793", turnstile_token: "tok" }),
      { env: createBaseEnv(), fetch: fetchErr, rateStore },
    );

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ ok: false, error: "erro_interno" });
    expect(consoleSpy).toHaveBeenCalledWith("optout_rpc_status", 500);
    consoleSpy.mockRestore();
  });
});
