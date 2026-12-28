import { createHash } from "node:crypto";
import {
  CONSENT_TEXT_VERSION,
  TURNSTILE_ACTION,
  WHATSAPP_E164_RE,
  isValidVipInteresse,
  normalizeBrWhatsapp,
} from "@/lib/vip";

export const TURNSTILE_SITEVERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export const DEFAULT_VIP_ALLOWED_HOST = "contatobikecenter.netlify.app";

export const VIP_MAX_BODY_BYTES = 4096;
export const VIP_RATE_LIMIT_MAX = 5;
export const VIP_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
export const TURNSTILE_TIMEOUT_MS = 5000;

export type VipEnvSource =
  | Record<string, string | undefined>
  | { get(key: string): string | undefined };

export interface VipRateStore {
  get(key: string, options?: { type?: "json" | "text" }): Promise<unknown>;
  setJSON?(key: string, data: unknown): Promise<unknown>;
  set?(key: string, data: string): Promise<unknown>;
}

export interface VipHandlerDeps {
  env: VipEnvSource;
  fetch: typeof globalThis.fetch;
  rateStore: VipRateStore;
  now?: number | (() => number);
}

export function readEnv(env: VipEnvSource | undefined, key: string): string {
  if (!env) return "";
  if (typeof (env as { get?: unknown }).get === "function") {
    return ((env as { get(k: string): string | undefined }).get(key) ?? "").trim();
  }
  return ((env as Record<string, string | undefined>)[key] ?? "").trim();
}

function extractHostname(value: string): string | null {
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return null;
  try {
    return new URL(trimmed).hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

export function getAllowedHosts(env: VipEnvSource | undefined): string[] {
  const custom = readEnv(env, "VIP_ALLOWED_HOSTS");
  if (custom) {
    const hosts = custom
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter((item) => item.length > 0 && !item.includes("://") && !item.includes(":") && !item.includes("/"));
    return Array.from(new Set(hosts));
  }

  const hosts = new Set<string>([DEFAULT_VIP_ALLOWED_HOST]);
  for (const key of ["URL", "DEPLOY_PRIME_URL"] as const) {
    const raw = readEnv(env, key);
    if (raw) {
      const host = extractHostname(raw);
      if (host) hosts.add(host);
    }
  }
  return Array.from(hosts);
}

export function isAllowedOrigin(
  originHeader: string | null,
  allowedHosts: readonly string[],
): boolean {
  if (!originHeader) return false;
  const normalized = originHeader.trim().toLowerCase();
  if (!normalized) return false;
  for (const host of allowedHosts) {
    if (normalized === `https://${host}`) {
      return true;
    }
  }
  return false;
}

export function resolveNow(now: VipHandlerDeps["now"]): number {
  if (typeof now === "function") return now();
  if (typeof now === "number") return now;
  return Date.now();
}

export function jsonResponse(
  status: number,
  payload: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

export function hashIpKey(salt: string, ip: string): string {
  const digest = createHash("sha256")
    .update(`${salt}${ip}`)
    .digest("hex");
  return `ip:${digest}`;
}

export function extractClientIp(req: Request): string | null {
  const nfIp = req.headers.get("x-nf-client-connection-ip")?.trim();
  return nfIp || null;
}

export function parseStoredTimestamps(raw: unknown): number[] {
  if (raw == null) return [];
  let data: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    data = JSON.parse(trimmed);
  }
  const list = Array.isArray(data)
    ? data
    : typeof data === "object" &&
        data !== null &&
        Array.isArray((data as { timestamps?: unknown }).timestamps)
      ? (data as { timestamps: unknown[] }).timestamps
      : [];
  return list.filter(
    (item): item is number => typeof item === "number" && Number.isFinite(item),
  );
}

export async function checkIpRateLimit(options: {
  rateStore: VipRateStore | undefined;
  rateKey: string;
  currentNow: number;
  maxAttempts?: number;
  windowMs?: number;
}): Promise<Response | null> {
  const maxAttempts = options.maxAttempts ?? VIP_RATE_LIMIT_MAX;
  const windowMs = options.windowMs ?? VIP_RATE_LIMIT_WINDOW_MS;
  try {
    if (!options.rateStore) {
      throw new Error("rateStore ausente");
    }
    const rawStored = await options.rateStore.get(options.rateKey, {
      type: "json",
    });
    const timestamps = parseStoredTimestamps(rawStored);
    const active = timestamps.filter(
      (ts) => options.currentNow - ts < windowMs,
    );

    if (active.length >= maxAttempts) {
      const oldest = Math.min(...active);
      const retryAfterSec = Math.max(
        1,
        Math.ceil((oldest + windowMs - options.currentNow) / 1000),
      );
      return jsonResponse(
        429,
        { ok: false, error: "muitas_tentativas" },
        { "Retry-After": String(retryAfterSec) },
      );
    }

    const updated = [...active, options.currentNow];
    if (typeof options.rateStore.setJSON === "function") {
      await options.rateStore.setJSON(options.rateKey, updated);
    } else if (typeof options.rateStore.set === "function") {
      await options.rateStore.set(options.rateKey, JSON.stringify(updated));
    } else {
      throw new Error("rateStore sem método de escrita");
    }
    return null;
  } catch {
    return jsonResponse(503, { ok: false, error: "indisponivel" });
  }
}

export async function verifyTurnstileToken(options: {
  fetch: typeof globalThis.fetch;
  secret: string;
  token: string;
  remoteIp: string;
  expectedAction: string;
  allowedHosts: readonly string[];
}): Promise<boolean> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TURNSTILE_TIMEOUT_MS);
  try {
    const formParams = new URLSearchParams({
      secret: options.secret,
      response: options.token,
      remoteip: options.remoteIp,
    });
    const verifyRes = await options.fetch(TURNSTILE_SITEVERIFY_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: formParams.toString(),
      signal: controller.signal,
    });

    if (!verifyRes.ok) {
      return false;
    }
    const verifyJson = (await verifyRes.json()) as {
      success?: unknown;
      action?: unknown;
      hostname?: unknown;
    };
    const verifiedHostname =
      typeof verifyJson?.hostname === "string"
        ? verifyJson.hostname.trim().toLowerCase()
        : "";
    return Boolean(
      verifyJson &&
        verifyJson.success === true &&
        verifyJson.action === options.expectedAction &&
        verifiedHostname &&
        options.allowedHosts.includes(verifiedHostname),
    );
  } catch {
    return false;
  } finally {
    clearTimeout(timeoutId);
  }
}

function parseOptionalUtm(value: unknown): { ok: true; value: string | null } | { ok: false } {
  if (value === undefined || value === null) {
    return { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return { ok: false };
  }
  const trimmed = value.trim();
  if (trimmed.length > 120 || value.length > 120) {
    return { ok: false };
  }
  return { ok: true, value: trimmed || null };
}

export async function handleVip(
  req: Request,
  deps: VipHandlerDeps,
): Promise<Response> {
  // 1. Flag off ou envs obrigatórias ausentes -> 503 sem ler o corpo nem chamar fetch
  const vipEnabled = readEnv(deps?.env, "VIP_ENABLED");
  if (vipEnabled !== "true") {
    return jsonResponse(503, { ok: false, error: "indisponivel" });
  }

  const turnstileSecret = readEnv(deps.env, "TURNSTILE_SECRET");
  const supabaseUrl = readEnv(deps.env, "SUPABASE_URL");
  const supabaseServiceRoleKey = readEnv(deps.env, "SUPABASE_SERVICE_ROLE_KEY");
  const vipRateSalt = readEnv(deps.env, "VIP_RATE_SALT");

  if (!turnstileSecret || !supabaseUrl || !supabaseServiceRoleKey || !vipRateSalt) {
    return jsonResponse(503, { ok: false, error: "indisponivel" });
  }

  // 2. Método != POST -> 405; Origin fora da allowlist -> 403; Content-Type != JSON ou corpo > 4 KB -> 400
  if (req.method.toUpperCase() !== "POST") {
    return jsonResponse(
      405,
      { ok: false, error: "metodo_nao_permitido" },
      { Allow: "POST" },
    );
  }

  const allowedHosts = getAllowedHosts(deps.env);
  if (!isAllowedOrigin(req.headers.get("origin"), allowedHosts)) {
    return jsonResponse(403, { ok: false, error: "origem" });
  }

  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return jsonResponse(400, { ok: false, error: "requisicao_invalida" });
  }

  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const len = Number(contentLengthHeader);
    if (!Number.isFinite(len) || len > VIP_MAX_BODY_BYTES) {
      return jsonResponse(400, { ok: false, error: "requisicao_invalida" });
    }
  }

  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return jsonResponse(400, { ok: false, error: "requisicao_invalida" });
  }

  const byteLength = new TextEncoder().encode(rawBody).byteLength;
  if (byteLength === 0 || byteLength > VIP_MAX_BODY_BYTES) {
    return jsonResponse(400, { ok: false, error: "requisicao_invalida" });
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return jsonResponse(400, { ok: false, error: "requisicao_invalida" });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse(400, { ok: false, error: "requisicao_invalida" });
  }

  // 3. Honeypot: campo `empresa` preenchido -> 200 { ok: true } sem chamar Turnstile, rate store nem Supabase
  if (
    body.empresa !== undefined &&
    body.empresa !== null &&
    String(body.empresa).trim() !== ""
  ) {
    return jsonResponse(200, { ok: true });
  }

  // 4. Rate limit por IP: 5 / 10 min em janela deslizante (fail-closed -> 503)
  const clientIp = extractClientIp(req);
  if (!clientIp) {
    return jsonResponse(503, { ok: false, error: "indisponivel" });
  }
  const rateKey = hashIpKey(vipRateSalt, clientIp);
  const currentNow = resolveNow(deps.now);
  const rateLimitResponse = await checkIpRateLimit({
    rateStore: deps.rateStore,
    rateKey,
    currentNow,
  });
  if (rateLimitResponse) {
    return rateLimitResponse;
  }

  // 5. Turnstile siteverify (form-urlencoded: secret, response, remoteip; timeout 5 s)
  const turnstileToken =
    typeof body.turnstile_token === "string" ? body.turnstile_token.trim() : "";
  const captchaOk = await verifyTurnstileToken({
    fetch: deps.fetch,
    secret: turnstileSecret,
    token: turnstileToken,
    remoteIp: clientIp,
    expectedAction: TURNSTILE_ACTION,
    allowedHosts,
  });
  if (!captchaOk) {
    return jsonResponse(403, { ok: false, error: "captcha" });
  }

  // 6. Validação do corpo (mesmas regras do banco, normalizando WhatsApp no servidor)
  const rawNome = typeof body.nome === "string" ? body.nome : "";
  const nome = rawNome.trim();
  if (nome.length < 1 || nome.length > 80 || rawNome.length > 80) {
    return jsonResponse(400, { ok: false, error: "dados_invalidos" });
  }

  const rawWhatsapp =
    typeof body.whatsapp === "string"
      ? body.whatsapp
      : typeof body.whatsapp_e164 === "string"
        ? body.whatsapp_e164
        : "";
  const whatsappE164 = normalizeBrWhatsapp(rawWhatsapp);
  if (!whatsappE164 || !WHATSAPP_E164_RE.test(whatsappE164)) {
    return jsonResponse(400, { ok: false, error: "dados_invalidos" });
  }

  if (!isValidVipInteresse(body.interesse)) {
    return jsonResponse(400, { ok: false, error: "dados_invalidos" });
  }

  if (body.consent !== true) {
    return jsonResponse(400, { ok: false, error: "dados_invalidos" });
  }

  const consentTextVersion =
    typeof body.consent_text_version === "string"
      ? body.consent_text_version
      : "";
  if (
    consentTextVersion !== CONSENT_TEXT_VERSION ||
    consentTextVersion.trim().length < 1 ||
    consentTextVersion.length > 64
  ) {
    return jsonResponse(400, { ok: false, error: "dados_invalidos" });
  }

  const utmSourceParsed = parseOptionalUtm(body.utm_source);
  const utmMediumParsed = parseOptionalUtm(body.utm_medium);
  const utmCampaignParsed = parseOptionalUtm(body.utm_campaign);
  if (!utmSourceParsed.ok || !utmMediumParsed.ok || !utmCampaignParsed.ok) {
    return jsonResponse(400, { ok: false, error: "dados_invalidos" });
  }

  // 7. Chama a RPC public.vip_lead_signup no Supabase (sem vazar nem logar PII)
  const rpcUrl = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/rpc/vip_lead_signup`;
  try {
    const rpcRes = await deps.fetch(rpcUrl, {
      method: "POST",
      headers: {
        apikey: supabaseServiceRoleKey,
        Authorization: `Bearer ${supabaseServiceRoleKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        p_nome: nome,
        p_whatsapp_e164: whatsappE164,
        p_interesse: body.interesse,
        p_consent_text_version: CONSENT_TEXT_VERSION,
        p_utm_source: utmSourceParsed.value,
        p_utm_campaign: utmCampaignParsed.value,
        p_utm_medium: utmMediumParsed.value,
      }),
    });

    if (rpcRes.status >= 200 && rpcRes.status < 300) {
      return jsonResponse(200, { ok: true });
    }
    console.error("vip_rpc_status", rpcRes.status);
    return jsonResponse(502, { ok: false, error: "erro_interno" });
  } catch {
    console.error("vip_rpc_status", 502);
    return jsonResponse(502, { ok: false, error: "erro_interno" });
  }
}
