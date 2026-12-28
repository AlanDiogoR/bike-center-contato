import type { VipLead } from "@/lib/vip-leads";

export const ADMIN_ALLOWED_EMAIL = "alandiogor@gmail.com";
export const ADMIN_SESSION_STORAGE_KEY = "bc_admin_session_v1";

export interface AdminSupabaseConfig {
  url: string;
  anonKey: string;
}

export interface AdminSession {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  email: string;
  userId: string;
}

export interface AdminStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface AdminAuthDeps {
  config?: AdminSupabaseConfig | null;
  fetch?: typeof globalThis.fetch;
  storage?: AdminStorageLike | null;
  now?: () => number;
}

export type AdminAuthResult<T> =
  | { ok: true; data: T }
  | {
      ok: false;
      error:
        | "config_ausente"
        | "email_nao_autorizado"
        | "credenciais_invalidas"
        | "sessao_expirada"
        | "erro_rede";
      message: string;
    };

export function isAllowedAdminEmail(
  email: string | null | undefined,
): boolean {
  if (typeof email !== "string") return false;
  return email.trim().toLowerCase() === ADMIN_ALLOWED_EMAIL;
}

export function getAdminSupabaseConfig(): AdminSupabaseConfig | null {
  const rawUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim();
  const anonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "").trim();
  if (!rawUrl || !anonKey) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return null;
    return {
      url: parsed.origin,
      anonKey,
    };
  } catch {
    return null;
  }
}

function resolveDeps(deps?: AdminAuthDeps) {
  const config =
    deps && "config" in deps ? (deps.config ?? null) : getAdminSupabaseConfig();
  const fetchFn = deps?.fetch ?? globalThis.fetch;
  const storage =
    deps && "storage" in deps
      ? (deps.storage ?? null)
      : typeof window !== "undefined"
        ? window.sessionStorage
        : null;
  const now = deps?.now ?? (() => Date.now());
  return { config, fetchFn, storage, now };
}

function readStoredSession(
  storage: AdminStorageLike | null,
): AdminSession | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(ADMIN_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AdminSession>;
    if (
      typeof parsed?.accessToken !== "string" ||
      typeof parsed?.refreshToken !== "string" ||
      typeof parsed?.expiresAt !== "number" ||
      typeof parsed?.email !== "string" ||
      typeof parsed?.userId !== "string"
    ) {
      return null;
    }
    return {
      accessToken: parsed.accessToken,
      refreshToken: parsed.refreshToken,
      expiresAt: parsed.expiresAt,
      email: parsed.email,
      userId: parsed.userId,
    };
  } catch {
    return null;
  }
}

function saveSession(
  storage: AdminStorageLike | null,
  session: AdminSession,
): void {
  if (!storage) return;
  try {
    storage.setItem(ADMIN_SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignora bloqueio de storage no navegador
  }
}

export function clearStoredAdminSession(
  storage?: AdminStorageLike | null,
): void {
  const target =
    storage !== undefined
      ? storage
      : typeof window !== "undefined"
        ? window.sessionStorage
        : null;
  if (!target) return;
  try {
    target.removeItem(ADMIN_SESSION_STORAGE_KEY);
  } catch {
    // Ignora bloqueio de storage no navegador
  }
}

interface SupabaseAuthUser {
  id?: unknown;
  email?: unknown;
}

async function fetchAuthUser(
  config: AdminSupabaseConfig,
  accessToken: string,
  fetchFn: typeof globalThis.fetch,
): Promise<{ id: string; email: string } | null> {
  const res = await fetchFn(`${config.url}/auth/v1/user`, {
    method: "GET",
    headers: {
      apikey: config.anonKey,
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (!res.ok) return null;
  const user = (await res.json().catch(() => null)) as SupabaseAuthUser | null;
  if (typeof user?.id !== "string" || typeof user?.email !== "string") {
    return null;
  }
  return { id: user.id, email: user.email };
}

async function revokeTokenBestEffort(
  config: AdminSupabaseConfig,
  accessToken: string,
  fetchFn: typeof globalThis.fetch,
): Promise<void> {
  try {
    await fetchFn(`${config.url}/auth/v1/logout`, {
      method: "POST",
      headers: {
        apikey: config.anonKey,
        Authorization: `Bearer ${accessToken}`,
      },
    });
  } catch {
    // Logout best-effort
  }
}

function computeExpiresAt(
  nowMs: number,
  expiresInSeconds: unknown,
): number {
  const sec =
    typeof expiresInSeconds === "number" && Number.isFinite(expiresInSeconds)
      ? Math.max(60, expiresInSeconds)
      : 3600;
  return nowMs + sec * 1000;
}

export async function signInWithPassword(
  email: string,
  password: string,
  deps?: AdminAuthDeps,
): Promise<AdminAuthResult<AdminSession>> {
  const { config, fetchFn, storage, now } = resolveDeps(deps);
  if (!config) {
    return {
      ok: false,
      error: "config_ausente",
      message:
        "Painel /admin sem configuração pública do Supabase neste ambiente.",
    };
  }

  const normalizedEmail = email.trim().toLowerCase();
  if (!isAllowedAdminEmail(normalizedEmail)) {
    return {
      ok: false,
      error: "email_nao_autorizado",
      message: "Acesso restrito ao e-mail administrador autorizado.",
    };
  }

  try {
    const res = await fetchFn(
      `${config.url}/auth/v1/token?grant_type=password`,
      {
        method: "POST",
        headers: {
          apikey: config.anonKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: normalizedEmail, password }),
      },
    );

    if (!res.ok) {
      return {
        ok: false,
        error: "credenciais_invalidas",
        message: "E-mail ou senha inválidos.",
      };
    }

    const tokenJson = (await res.json()) as {
      access_token?: unknown;
      refresh_token?: unknown;
      expires_in?: unknown;
    };
    if (
      typeof tokenJson.access_token !== "string" ||
      typeof tokenJson.refresh_token !== "string"
    ) {
      return {
        ok: false,
        error: "credenciais_invalidas",
        message: "Não foi possível validar a sessão.",
      };
    }

    const user = await fetchAuthUser(config, tokenJson.access_token, fetchFn);
    if (!user || !isAllowedAdminEmail(user.email)) {
      await revokeTokenBestEffort(config, tokenJson.access_token, fetchFn);
      clearStoredAdminSession(storage);
      return {
        ok: false,
        error: "email_nao_autorizado",
        message: "Acesso restrito ao e-mail administrador autorizado.",
      };
    }

    const session: AdminSession = {
      accessToken: tokenJson.access_token,
      refreshToken: tokenJson.refresh_token,
      expiresAt: computeExpiresAt(now(), tokenJson.expires_in),
      email: user.email.trim().toLowerCase(),
      userId: user.id,
    };
    saveSession(storage, session);
    return { ok: true, data: session };
  } catch {
    return {
      ok: false,
      error: "erro_rede",
      message: "Erro de conexão ao autenticar. Tente novamente.",
    };
  }
}

export async function requestMagicLink(
  email: string,
  redirectTo: string,
  deps?: AdminAuthDeps,
): Promise<AdminAuthResult<{ sent: true }>> {
  const { config, fetchFn } = resolveDeps(deps);
  if (!config) {
    return {
      ok: false,
      error: "config_ausente",
      message:
        "Painel /admin sem configuração pública do Supabase neste ambiente.",
    };
  }

  const normalizedEmail = email.trim().toLowerCase();
  if (!isAllowedAdminEmail(normalizedEmail)) {
    return {
      ok: false,
      error: "email_nao_autorizado",
      message: "Acesso restrito ao e-mail administrador autorizado.",
    };
  }

  try {
    const res = await fetchFn(`${config.url}/auth/v1/otp`, {
      method: "POST",
      headers: {
        apikey: config.anonKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: normalizedEmail,
        create_user: false,
        email_redirect_to: redirectTo,
      }),
    });

    if (!res.ok) {
      return {
        ok: false,
        error: "erro_rede",
        message: "Não foi possível enviar o link mágico agora.",
      };
    }
    return { ok: true, data: { sent: true } };
  } catch {
    return {
      ok: false,
      error: "erro_rede",
      message: "Erro de conexão ao solicitar o link mágico.",
    };
  }
}

export async function consumeSessionFromHash(
  hash: string,
  deps?: AdminAuthDeps,
): Promise<AdminAuthResult<AdminSession> | null> {
  if (!hash || !hash.includes("access_token=")) return null;
  const params = new URLSearchParams(
    hash.startsWith("#") ? hash.slice(1) : hash,
  );
  const accessToken = params.get("access_token")?.trim() ?? "";
  const refreshToken = params.get("refresh_token")?.trim() ?? "";
  const expiresInRaw = Number(params.get("expires_in") ?? "3600");
  if (!accessToken || !refreshToken) return null;

  const { config, fetchFn, storage, now } = resolveDeps(deps);
  if (!config) {
    return {
      ok: false,
      error: "config_ausente",
      message:
        "Painel /admin sem configuração pública do Supabase neste ambiente.",
    };
  }

  try {
    const user = await fetchAuthUser(config, accessToken, fetchFn);
    if (!user || !isAllowedAdminEmail(user.email)) {
      await revokeTokenBestEffort(config, accessToken, fetchFn);
      clearStoredAdminSession(storage);
      return {
        ok: false,
        error: "email_nao_autorizado",
        message: "Acesso restrito ao e-mail administrador autorizado.",
      };
    }

    const session: AdminSession = {
      accessToken,
      refreshToken,
      expiresAt: computeExpiresAt(now(), expiresInRaw),
      email: user.email.trim().toLowerCase(),
      userId: user.id,
    };
    saveSession(storage, session);
    return { ok: true, data: session };
  } catch {
    return {
      ok: false,
      error: "erro_rede",
      message: "Não foi possível validar o link de acesso.",
    };
  }
}

async function refreshAdminSession(
  config: AdminSupabaseConfig,
  refreshToken: string,
  fetchFn: typeof globalThis.fetch,
  nowMs: number,
): Promise<AdminSession | null> {
  const res = await fetchFn(
    `${config.url}/auth/v1/token?grant_type=refresh_token`,
    {
      method: "POST",
      headers: {
        apikey: config.anonKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ refresh_token: refreshToken }),
    },
  );
  if (!res.ok) return null;
  const tokenJson = (await res.json().catch(() => null)) as {
    access_token?: unknown;
    refresh_token?: unknown;
    expires_in?: unknown;
  } | null;
  if (
    typeof tokenJson?.access_token !== "string" ||
    typeof tokenJson?.refresh_token !== "string"
  ) {
    return null;
  }
  const user = await fetchAuthUser(config, tokenJson.access_token, fetchFn);
  if (!user || !isAllowedAdminEmail(user.email)) {
    await revokeTokenBestEffort(config, tokenJson.access_token, fetchFn);
    return null;
  }
  return {
    accessToken: tokenJson.access_token,
    refreshToken: tokenJson.refresh_token,
    expiresAt: computeExpiresAt(nowMs, tokenJson.expires_in),
    email: user.email.trim().toLowerCase(),
    userId: user.id,
  };
}

export async function getValidAdminSession(
  deps?: AdminAuthDeps,
): Promise<AdminSession | null> {
  const { config, fetchFn, storage, now } = resolveDeps(deps);
  if (!config) return null;

  const stored = readStoredSession(storage);
  if (!stored) return null;

  if (!isAllowedAdminEmail(stored.email)) {
    await revokeTokenBestEffort(config, stored.accessToken, fetchFn);
    clearStoredAdminSession(storage);
    return null;
  }

  try {
    const nowMs = now();
    if (stored.expiresAt <= nowMs + 30_000) {
      const refreshed = await refreshAdminSession(
        config,
        stored.refreshToken,
        fetchFn,
        nowMs,
      );
      if (!refreshed) {
        clearStoredAdminSession(storage);
        return null;
      }
      saveSession(storage, refreshed);
      return refreshed;
    }

    const user = await fetchAuthUser(config, stored.accessToken, fetchFn);
    if (!user || !isAllowedAdminEmail(user.email)) {
      clearStoredAdminSession(storage);
      return null;
    }
    return {
      ...stored,
      email: user.email.trim().toLowerCase(),
      userId: user.id,
    };
  } catch {
    return null;
  }
}

export async function signOutAdmin(
  session: AdminSession | null,
  deps?: AdminAuthDeps,
): Promise<void> {
  const { config, fetchFn, storage } = resolveDeps(deps);
  clearStoredAdminSession(storage);
  if (config && session?.accessToken) {
    await revokeTokenBestEffort(config, session.accessToken, fetchFn);
  }
}

const ADMIN_LEADS_SELECT =
  "id,nome,whatsapp_e164,interesse,consent_at,consent_text_version,utm_source,utm_medium,utm_campaign,opted_out_at,created_at";

export async function fetchAdminLeads(
  session: AdminSession,
  deps?: AdminAuthDeps,
): Promise<AdminAuthResult<VipLead[]>> {
  const { config, fetchFn } = resolveDeps(deps);
  if (!config) {
    return {
      ok: false,
      error: "config_ausente",
      message: "Configuração do Supabase ausente.",
    };
  }
  if (!isAllowedAdminEmail(session.email)) {
    return {
      ok: false,
      error: "email_nao_autorizado",
      message: "Acesso restrito ao administrador.",
    };
  }

  try {
    const url = `${config.url}/rest/v1/vip_leads?select=${ADMIN_LEADS_SELECT}&order=created_at.desc`;
    const res = await fetchFn(url, {
      method: "GET",
      headers: {
        apikey: config.anonKey,
        Authorization: `Bearer ${session.accessToken}`,
      },
    });
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        error: "sessao_expirada",
        message: "Sessão expirada ou sem permissão.",
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        error: "erro_rede",
        message: "Não foi possível carregar os leads agora.",
      };
    }
    const rows = (await res.json()) as VipLead[];
    return { ok: true, data: Array.isArray(rows) ? rows : [] };
  } catch {
    return {
      ok: false,
      error: "erro_rede",
      message: "Erro de conexão ao buscar os leads.",
    };
  }
}

export async function markLeadOptedOut(
  session: AdminSession,
  leadId: string,
  deps?: AdminAuthDeps,
): Promise<AdminAuthResult<VipLead>> {
  const { config, fetchFn, now } = resolveDeps(deps);
  if (!config) {
    return {
      ok: false,
      error: "config_ausente",
      message: "Configuração do Supabase ausente.",
    };
  }
  if (!isAllowedAdminEmail(session.email)) {
    return {
      ok: false,
      error: "email_nao_autorizado",
      message: "Acesso restrito ao administrador.",
    };
  }

  try {
    const optedOutAt = new Date(now()).toISOString();
    const url = `${config.url}/rest/v1/vip_leads?id=eq.${encodeURIComponent(leadId)}`;
    const res = await fetchFn(url, {
      method: "PATCH",
      headers: {
        apikey: config.anonKey,
        Authorization: `Bearer ${session.accessToken}`,
        "Content-Type": "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify({ opted_out_at: optedOutAt }),
    });
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        error: "sessao_expirada",
        message: "Sessão expirada ou sem permissão.",
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        error: "erro_rede",
        message: "Não foi possível marcar SAIR para este contato.",
      };
    }
    const rows = (await res.json().catch(() => [])) as VipLead[];
    if (!Array.isArray(rows) || rows.length === 0) {
      return {
        ok: false,
        error: "erro_rede",
        message: "Lead não encontrado ou sem permissão de atualização.",
      };
    }
    return { ok: true, data: rows[0] };
  } catch {
    return {
      ok: false,
      error: "erro_rede",
      message: "Erro de conexão ao registrar SAIR.",
    };
  }
}
