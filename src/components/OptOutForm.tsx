"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  OPTOUT_NEUTRAL_MESSAGE,
  TURNSTILE_OPTOUT_ACTION,
  VIP_OPT_OUT_HREF,
  VIP_STORAGE_KEY,
  normalizeBrWhatsapp,
} from "@/lib/vip";

export const OPTOUT_TURNSTILE_SCRIPT_SRC =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

interface TurnstileRenderOptions {
  sitekey: string;
  action?: string;
  size?: "flexible" | "normal" | "compact";
  language?: string;
  callback?: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: () => void;
}

interface TurnstileGlobal {
  render: (
    container: HTMLElement,
    options: TurnstileRenderOptions,
  ) => string | undefined;
  reset: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileGlobal;
  }
}

export function OptOutForm() {
  const whatsappId = useId();
  const empresaId = useId();
  const errorId = useId();
  const robotHintId = useId();

  const turnstileSiteKey = (
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? ""
  ).trim();
  const hasTurnstileKey = turnstileSiteKey.length > 0;

  const [whatsapp, setWhatsapp] = useState("");
  const [empresa, setEmpresa] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [neutralMessage, setNeutralMessage] = useState<string | null>(null);
  const [turnstileSize, setTurnstileSize] = useState<"flexible" | "compact">(
    "flexible",
  );

  const formRef = useRef<HTMLFormElement | null>(null);
  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
  const widgetRenderedRef = useRef(false);
  const widgetIdRef = useRef<string | undefined>(undefined);

  useLayoutEffect(() => {
    if (neutralMessage || !hasTurnstileKey) return;
    const container = turnstileContainerRef.current;
    if (!container) return;
    setTurnstileSize(container.clientWidth >= 300 ? "flexible" : "compact");
  }, [neutralMessage, hasTurnstileKey]);

  const renderTurnstileWidget = useCallback(() => {
    if (!hasTurnstileKey || widgetRenderedRef.current) return;
    if (typeof window === "undefined" || !window.turnstile?.render) return;
    const container = turnstileContainerRef.current;
    if (!container) return;

    widgetRenderedRef.current = true;
    widgetIdRef.current = window.turnstile.render(container, {
      sitekey: turnstileSiteKey,
      action: TURNSTILE_OPTOUT_ACTION,
      size: turnstileSize,
      language: "pt-br",
      callback: (token: string) => {
        setTurnstileToken(token);
      },
      "expired-callback": () => {
        setTurnstileToken("");
      },
      "error-callback": () => {
        setTurnstileToken("");
      },
    });
  }, [hasTurnstileKey, turnstileSiteKey, turnstileSize]);

  const activateTurnstile = useCallback(() => {
    if (!hasTurnstileKey || typeof document === "undefined") return;
    let script = document.querySelector<HTMLScriptElement>(
      `script[src="${OPTOUT_TURNSTILE_SCRIPT_SRC}"]`,
    );
    if (!script) {
      script = document.createElement("script");
      script.src = OPTOUT_TURNSTILE_SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      script.addEventListener("load", () => {
        renderTurnstileWidget();
      });
      document.head.appendChild(script);
    }
    renderTurnstileWidget();
  }, [hasTurnstileKey, renderTurnstileWidget]);

  useEffect(() => {
    if (neutralMessage || !hasTurnstileKey) return;
    const formEl = formRef.current;
    if (!formEl) return;

    const handleFocusIn = () => {
      activateTurnstile();
    };
    formEl.addEventListener("focusin", handleFocusIn);

    const rafId =
      typeof window.requestAnimationFrame === "function"
        ? window.requestAnimationFrame(() => activateTurnstile())
        : null;
    const timeoutId =
      rafId === null ? window.setTimeout(() => activateTurnstile(), 0) : null;

    return () => {
      formEl.removeEventListener("focusin", handleFocusIn);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    };
  }, [neutralMessage, hasTurnstileKey, activateTurnstile]);

  function resetTurnstile() {
    setTurnstileToken("");
    if (typeof window !== "undefined" && window.turnstile?.reset) {
      if (widgetIdRef.current !== undefined) {
        window.turnstile.reset(widgetIdRef.current);
      } else {
        window.turnstile.reset();
      }
    }
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMsg("");

    const domEmpresa =
      (
        event.currentTarget.elements.namedItem(
          "empresa",
        ) as HTMLInputElement | null
      )?.value ?? "";
    if (empresa.trim().length > 0 || domEmpresa.trim().length > 0) {
      return;
    }

    if (!hasTurnstileKey) {
      setErrorMsg(
        "O descadastro pelo site está indisponível agora. Use o botão Enviar SAIR pelo WhatsApp abaixo.",
      );
      return;
    }

    if (!turnstileToken) {
      activateTurnstile();
      return;
    }

    const normalizedWhatsapp = normalizeBrWhatsapp(whatsapp);
    if (!normalizedWhatsapp) {
      setErrorMsg("Informe um WhatsApp válido com DDD.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/sair", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          whatsapp: normalizedWhatsapp,
          turnstile_token: turnstileToken,
          empresa: "",
        }),
      });

      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
      } | null;

      if (!response.ok || data?.ok !== true) {
        resetTurnstile();
        setErrorMsg(
          "Não foi possível registrar sua solicitação agora. Tente novamente ou envie SAIR pelo WhatsApp.",
        );
        return;
      }

      try {
        window.localStorage.removeItem(VIP_STORAGE_KEY);
      } catch {
        // Ignora bloqueio de storage no navegador
      }
      setNeutralMessage(
        typeof data.message === "string" && data.message.trim().length > 0
          ? data.message
          : OPTOUT_NEUTRAL_MESSAGE,
      );
    } catch {
      resetTurnstile();
      setErrorMsg(
        "Não foi possível registrar sua solicitação agora. Tente novamente ou envie SAIR pelo WhatsApp.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (neutralMessage) {
    return (
      <div className="rounded-2xl border border-[#ead7b8] bg-white p-5 text-ink shadow-sm">
        <p
          role="status"
          aria-live="polite"
          className="text-base font-bold text-pine"
        >
          {neutralMessage}
        </p>
        <p className="mt-3 text-sm leading-snug text-muted">
          Se preferir confirmar diretamente com nossa equipe, você também pode
          enviar a mensagem SAIR no WhatsApp da loja.
        </p>
        <div className="mt-5 flex flex-col gap-3">
          <a
            href={VIP_OPT_OUT_HREF}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-12 w-full items-center justify-center rounded-xl border border-[#ead7b8] bg-paper px-4 py-3 text-sm font-bold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            Enviar SAIR pelo WhatsApp
          </a>
          <Link
            href="/"
            className="inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-pine px-4 py-3 text-base font-bold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            Voltar para os contatos
          </Link>
        </div>
      </div>
    );
  }

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      noValidate
      className="relative space-y-4 rounded-2xl border border-[#ead7b8] bg-white p-5 text-ink shadow-sm"
    >
      <p className="text-sm leading-snug text-muted">
        Informe seu WhatsApp com DDD para deixar de receber ofertas e novidades
        da Bike Center Fartura. Por privacidade, a confirmação é sempre neutra e
        não exibe se o número estava cadastrado.
      </p>

      <div>
        <label
          htmlFor={whatsappId}
          className="block text-sm font-semibold text-ink"
        >
          WhatsApp
        </label>
        <input
          id={whatsappId}
          name="whatsapp"
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          required
          placeholder="(14) 99999-9999"
          value={whatsapp}
          onChange={(e) => setWhatsapp(e.target.value)}
          className="mt-1.5 h-12 w-full rounded-xl border border-[#ead7b8] bg-paper px-3 text-base text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        />
      </div>

      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-[9999px] top-auto h-0 w-0 overflow-hidden opacity-0"
      >
        <label htmlFor={empresaId} aria-hidden="true">
          Empresa
        </label>
        <input
          id={empresaId}
          name="empresa"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          value={empresa}
          onChange={(e) => setEmpresa(e.target.value)}
        />
      </div>

      {hasTurnstileKey ? (
        <>
          <div
            ref={turnstileContainerRef}
            data-testid="optout-turnstile-container"
            className={`${turnstileSize === "compact" ? "h-[147px]" : "h-[72px]"} w-full max-w-full overflow-hidden`}
          />
          <p
            id={robotHintId}
            aria-live="polite"
            className="min-h-4 text-xs font-medium text-muted"
          >
            {!turnstileToken ? "Verificando que você não é um robô…" : ""}
          </p>
        </>
      ) : (
        <p className="rounded-xl border border-[#ead7b8] bg-paper px-3 py-2.5 text-xs font-medium text-ink">
          O formulário automático está temporariamente desativado. Você pode
          solicitar a remoção imediatamente pelo WhatsApp abaixo.
        </p>
      )}

      {errorMsg ? (
        <p
          id={errorId}
          role="alert"
          className="text-sm font-semibold text-[#9a3412]"
        >
          {errorMsg}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={!hasTurnstileKey || submitting || !turnstileToken}
        aria-describedby={
          hasTurnstileKey && !turnstileToken ? robotHintId : undefined
        }
        className="inline-flex min-h-12 w-full items-center justify-center rounded-xl bg-pine px-4 py-3 text-base font-bold text-white disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
      >
        {submitting ? "Registrando…" : "Confirmar saída da lista"}
      </button>

      <div className="space-y-2 border-t border-[#ead7b8] pt-3 text-center">
        <a
          href={VIP_OPT_OUT_HREF}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-[#ead7b8] bg-paper px-4 py-2.5 text-sm font-semibold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          Enviar SAIR pelo WhatsApp
        </a>
        <Link
          href="/"
          className="inline-block text-xs font-semibold text-muted underline"
        >
          Voltar para os contatos
        </Link>
      </div>
    </form>
  );
}

export default OptOutForm;
