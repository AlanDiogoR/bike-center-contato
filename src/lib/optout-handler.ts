import {
  OPTOUT_NEUTRAL_MESSAGE,
  TURNSTILE_OPTOUT_ACTION,
  WHATSAPP_E164_RE,
  normalizeBrWhatsapp,
} from "@/lib/vip";
import {
  checkIpRateLimit,
  extractClientIp,
  getAllowedHosts,
  hashIpKey,
  isAllowedOrigin,
  jsonResponse,
  readEnv,
  resolveNow,
  verifyTurnstileToken,
  type VipHandlerDeps,
} from "@/lib/vip-handler";

export const OPTOUT_MAX_BODY_BYTES = 2048;

export async function handleOptOut(
  req: Request,
  deps: VipHandlerDeps,
): Promise<Response> {
  // 1. Envs obrigatórias de servidor -> 503 sem ler corpo nem chamar fetch/store.
  //    Não bloqueia por VIP_ENABLED para garantir direito LGPD mesmo com captação pausada.
  const turnstileSecret = readEnv(deps?.env, "TURNSTILE_SECRET");
  const supabaseUrl = readEnv(deps?.env, "SUPABASE_URL");
  const supabaseServiceRoleKey = readEnv(
    deps?.env,
    "SUPABASE_SERVICE_ROLE_KEY",
  );
  const vipRateSalt = readEnv(deps?.env, "VIP_RATE_SALT");

  if (
    !turnstileSecret ||
    !supabaseUrl ||
    !supabaseServiceRoleKey ||
    !vipRateSalt
  ) {
    return jsonResponse(503, { ok: false, error: "indisponivel" });
  }

  // 2. Método != POST -> 405; Origin fora da allowlist -> 403; Content-Type/tamanho/JSON -> 400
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
    if (!Number.isFinite(len) || len > OPTOUT_MAX_BODY_BYTES) {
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
  if (byteLength === 0 || byteLength > OPTOUT_MAX_BODY_BYTES) {
    return jsonResponse(400, { ok: false, error: "requisicao_invalida" });
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return jsonResponse(400, { ok: false, error: "requisicao_invalida" });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonResponse(400, { ok: false, error: "requisicao_invalida" });
  }

  // 3. Honeypot: campo `empresa` preenchido -> resposta neutra sem tocar em serviços externos
  if (
    body.empresa !== undefined &&
    body.empresa !== null &&
    String(body.empresa).trim() !== ""
  ) {
    return jsonResponse(200, { ok: true, message: OPTOUT_NEUTRAL_MESSAGE });
  }

  // 4. Rate limit por IP hasheado (5 / 10 min; fail-closed -> 503)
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

  // 5. Turnstile siteverify (action = vip_optout)
  const turnstileToken =
    typeof body.turnstile_token === "string" ? body.turnstile_token.trim() : "";
  const captchaOk = await verifyTurnstileToken({
    fetch: deps.fetch,
    secret: turnstileSecret,
    token: turnstileToken,
    remoteIp: clientIp,
    expectedAction: TURNSTILE_OPTOUT_ACTION,
    allowedHosts,
  });
  if (!captchaOk) {
    return jsonResponse(403, { ok: false, error: "captcha" });
  }

  // 6. Valida e normaliza telefone brasileiro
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

  // 7. Chama RPC server-only public.vip_lead_opt_out (sempre resposta neutra, sem vazar existência)
  const rpcUrl = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/rpc/vip_lead_opt_out`;
  try {
    const rpcRes = await deps.fetch(rpcUrl, {
      method: "POST",
      headers: {
        apikey: supabaseServiceRoleKey,
        Authorization: `Bearer ${supabaseServiceRoleKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        p_whatsapp_e164: whatsappE164,
      }),
    });

    if (rpcRes.status >= 200 && rpcRes.status < 300) {
      return jsonResponse(200, { ok: true, message: OPTOUT_NEUTRAL_MESSAGE });
    }
    console.error("optout_rpc_status", rpcRes.status);
    return jsonResponse(502, { ok: false, error: "erro_interno" });
  } catch {
    console.error("optout_rpc_status", 502);
    return jsonResponse(502, { ok: false, error: "erro_interno" });
  }
}
