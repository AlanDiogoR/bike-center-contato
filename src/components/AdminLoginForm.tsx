"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import {
  ADMIN_ALLOWED_EMAIL,
  consumeSessionFromHash,
  getAdminSupabaseConfig,
  getValidAdminSession,
  requestMagicLink,
  signInWithPassword,
} from "@/lib/admin-auth";
import { store } from "@/lib/links";

export function AdminLoginForm() {
  const router = useRouter();
  const emailId = useId();
  const passwordId = useId();
  const errorId = useId();

  const [configReady] = useState<boolean>(
    () => getAdminSupabaseConfig() !== null,
  );
  const [checking, setChecking] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [magicSending, setMagicSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [statusMsg, setStatusMsg] = useState("");

  useEffect(() => {
    let active = true;

    async function checkInitial() {
      if (!configReady) {
        if (active) setChecking(false);
        return;
      }

      if (typeof window !== "undefined" && window.location.hash) {
        const hashResult = await consumeSessionFromHash(window.location.hash);
        // Remove tokens da URL imediatamente após processar o hash
        try {
          window.history.replaceState(
            null,
            "",
            window.location.pathname + window.location.search,
          );
        } catch {
          // Ignora falha de history
        }
        if (!active) return;
        if (hashResult?.ok) {
          router.replace("/admin");
          return;
        }
        if (hashResult && !hashResult.ok) {
          setErrorMsg(hashResult.message);
          setChecking(false);
          return;
        }
      }

      const session = await getValidAdminSession();
      if (!active) return;
      if (session) {
        router.replace("/admin");
        return;
      }
      setChecking(false);
    }

    void checkInitial();
    return () => {
      active = false;
    };
  }, [configReady, router]);

  async function handlePasswordLogin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMsg("");
    setStatusMsg("");

    if (!configReady) {
      setErrorMsg(
        "Configuração pública do Supabase ausente neste ambiente.",
      );
      return;
    }

    setSubmitting(true);
    try {
      const result = await signInWithPassword(email, password);
      if (!result.ok) {
        setErrorMsg(result.message);
        return;
      }
      router.replace("/admin");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleMagicLink() {
    setErrorMsg("");
    setStatusMsg("");
    if (!configReady) {
      setErrorMsg(
        "Configuração pública do Supabase ausente neste ambiente.",
      );
      return;
    }
    setMagicSending(true);
    try {
      const redirectTo =
        typeof window !== "undefined"
          ? `${window.location.origin}/admin/login/`
          : "https://contatobikecenter.netlify.app/admin/login/";
      const result = await requestMagicLink(email, redirectTo);
      if (!result.ok) {
        setErrorMsg(result.message);
        return;
      }
      setStatusMsg(
        "Link de acesso enviado para o e-mail administrador autorizado.",
      );
    } finally {
      setMagicSending(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10">
      <header className="mb-6 text-center">
        <p className="font-display text-xs uppercase tracking-[0.18em] text-[#9a3412]">
          {store.name}
        </p>
        <h1 className="mt-1 font-display text-3xl uppercase leading-tight text-ink">
          Acesso Admin VIP
        </h1>
        <p className="mt-2 text-sm text-muted">
          Área restrita à gestão de leads VIP ({ADMIN_ALLOWED_EMAIL}).
        </p>
      </header>

      <div className="rounded-2xl border border-[#ead7b8] bg-white p-5 shadow-sm">
        {!configReady ? (
          <div
            role="status"
            className="mb-4 rounded-xl border border-[#ead7b8] bg-paper p-3 text-xs font-medium text-ink"
          >
            Painel aguardando configuração de{" "}
            <code className="font-mono">NEXT_PUBLIC_SUPABASE_URL</code> e{" "}
            <code className="font-mono">NEXT_PUBLIC_SUPABASE_ANON_KEY</code> no
            Netlify.
          </div>
        ) : null}

        {checking ? (
          <p className="py-6 text-center text-sm text-muted">
            Verificando sessão…
          </p>
        ) : (
          <form onSubmit={handlePasswordLogin} noValidate className="space-y-4">
            <div>
              <label
                htmlFor={emailId}
                className="block text-sm font-semibold text-ink"
              >
                E-mail
              </label>
              <input
                id={emailId}
                name="email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={ADMIN_ALLOWED_EMAIL}
                className="mt-1.5 h-12 w-full rounded-xl border border-[#ead7b8] bg-paper px-3 text-base text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              />
            </div>

            <div>
              <label
                htmlFor={passwordId}
                className="block text-sm font-semibold text-ink"
              >
                Senha
              </label>
              <input
                id={passwordId}
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5 h-12 w-full rounded-xl border border-[#ead7b8] bg-paper px-3 text-base text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              />
            </div>

            {errorMsg ? (
              <p
                id={errorId}
                role="alert"
                className="text-sm font-semibold text-[#9a3412]"
              >
                {errorMsg}
              </p>
            ) : null}

            {statusMsg ? (
              <p
                role="status"
                aria-live="polite"
                className="text-sm font-semibold text-pine"
              >
                {statusMsg}
              </p>
            ) : null}

            <button
              type="submit"
              disabled={!configReady || submitting}
              className="inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-pine px-4 py-3 text-base font-bold text-white disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
            >
              {submitting ? "Entrando…" : "Entrar"}
            </button>

            <button
              type="button"
              onClick={handleMagicLink}
              disabled={!configReady || magicSending || !email.trim()}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-[#ead7b8] bg-paper px-4 py-2.5 text-sm font-semibold text-ink disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
            >
              {magicSending ? "Enviando link…" : "Receber link por e-mail"}
            </button>
          </form>
        )}

        <div className="mt-5 border-t border-[#ead7b8] pt-3 text-center">
          <Link
            href="/"
            className="inline-block text-xs font-semibold text-muted underline"
          >
            Voltar para a página pública
          </Link>
        </div>
      </div>
    </main>
  );
}

export default AdminLoginForm;
