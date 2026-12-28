import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PHONE_CLARO } from "@/lib/links";
import {
  OPTOUT_NEUTRAL_MESSAGE,
  TURNSTILE_OPTOUT_ACTION,
  VIP_STORAGE_KEY,
} from "@/lib/vip";
import {
  OPTOUT_TURNSTILE_SCRIPT_SRC,
  OptOutForm,
} from "./OptOutForm";

const CF_TEST_SITE_KEY = "1x00000000000000000000AA";

describe("OptOutForm (/sair)", () => {
  const originalFetch = globalThis.fetch;
  const originalSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

  beforeEach(() => {
    window.localStorage.clear();
    document
      .querySelectorAll(`script[src="${OPTOUT_TURNSTILE_SCRIPT_SRC}"]`)
      .forEach((s) => s.remove());
    delete window.turnstile;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalSiteKey === undefined) {
      delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
    } else {
      process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = originalSiteKey;
    }
    vi.restoreAllMocks();
  });

  it("sem TURNSTILE_SITE_KEY mantém envio desabilitado e oferece alternativa via WhatsApp SAIR", () => {
    delete process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
    render(<OptOutForm />);

    expect(
      screen.getByRole("button", { name: /Confirmar saída da lista/i }),
    ).toBeDisabled();
    expect(
      screen.getByText(/formulário automático está temporariamente desativado/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Enviar SAIR pelo WhatsApp/i }),
    ).toHaveAttribute("href", `https://wa.me/${PHONE_CLARO}?text=SAIR`);
  });

  it("envia opt-out com Turnstile, exibe resposta neutra em aria-live e remove vip_cadastrado do localStorage", async () => {
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = CF_TEST_SITE_KEY;
    window.localStorage.setItem(VIP_STORAGE_KEY, "1");

    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({ ok: true, message: OPTOUT_NEUTRAL_MESSAGE }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;

    let issueToken: ((token: string) => void) | undefined;
    window.turnstile = {
      render: vi.fn((_el, opts) => {
        expect(opts.action).toBe(TURNSTILE_OPTOUT_ACTION);
        issueToken = opts.callback;
        return "w-optout";
      }),
      reset: vi.fn(),
    };

    render(<OptOutForm />);
    const input = screen.getByLabelText("WhatsApp");
    const submitBtn = screen.getByRole("button", {
      name: /Confirmar saída da lista/i,
    });

    fireEvent.focusIn(input);
    fireEvent.change(input, { target: { value: "(14) 99166-7793" } });
    expect(submitBtn).toBeDisabled();

    act(() => {
      issueToken?.("tok-optout-123");
    });
    expect(submitBtn).not.toBeDisabled();

    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("/api/sair");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      whatsapp: "+5514991667793",
      turnstile_token: "tok-optout-123",
      empresa: "",
    });

    const status = await screen.findByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveTextContent(OPTOUT_NEUTRAL_MESSAGE);
    expect(window.localStorage.getItem(VIP_STORAGE_KEY)).toBeNull();
  });

  it("reseta Turnstile e exibe alerta quando /api/sair falha", async () => {
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = CF_TEST_SITE_KEY;
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify({ ok: false, error: "captcha" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;

    const resetMock = vi.fn();
    window.turnstile = {
      render: vi.fn((_el, opts) => {
        opts.callback?.("tok-bad");
        return "w-err";
      }),
      reset: resetMock,
    };

    render(<OptOutForm />);
    const input = screen.getByLabelText("WhatsApp");
    fireEvent.focusIn(input);
    fireEvent.change(input, { target: { value: "(14) 99166-7793" } });
    fireEvent.click(
      screen.getByRole("button", { name: /Confirmar saída da lista/i }),
    );

    await waitFor(() => {
      expect(resetMock).toHaveBeenCalledWith("w-err");
    });
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("honeypot preenchido impede envio para /api/sair", () => {
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = CF_TEST_SITE_KEY;
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;

    const { container } = render(<OptOutForm />);
    const honeypot = container.querySelector(
      'input[name="empresa"]',
    ) as HTMLInputElement;
    fireEvent.change(honeypot, { target: { value: "Spam" } });
    fireEvent.submit(honeypot.closest("form")!);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("funciona normalmente em /sair com VIP_ENABLED=false quando NEXT_PUBLIC_TURNSTILE_SITE_KEY está definida", async () => {
    const prevVipEnabled = process.env.VIP_ENABLED;
    const prevPublicVipEnabled = process.env.NEXT_PUBLIC_VIP_ENABLED;
    process.env.VIP_ENABLED = "false";
    process.env.NEXT_PUBLIC_VIP_ENABLED = "";
    process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = CF_TEST_SITE_KEY;

    try {
      const fetchMock = vi.fn(async () => {
        return new Response(
          JSON.stringify({ ok: true, message: OPTOUT_NEUTRAL_MESSAGE }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      });
      globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;

      let issueToken: ((token: string) => void) | undefined;
      window.turnstile = {
        render: vi.fn((_el, opts) => {
          expect(opts.sitekey).toBe(CF_TEST_SITE_KEY);
          expect(opts.action).toBe(TURNSTILE_OPTOUT_ACTION);
          issueToken = opts.callback;
          return "w-flag-off";
        }),
        reset: vi.fn(),
      };

      render(<OptOutForm />);

      expect(
        screen.queryByText(/formulário automático está temporariamente desativado/i),
      ).not.toBeInTheDocument();
      expect(
        screen.getByTestId("optout-turnstile-container"),
      ).toBeInTheDocument();

      const input = screen.getByLabelText("WhatsApp");
      fireEvent.focusIn(input);
      fireEvent.change(input, { target: { value: "(14) 99166-7793" } });

      act(() => {
        issueToken?.("tok-flag-off");
      });

      fireEvent.click(
        screen.getByRole("button", { name: /Confirmar saída da lista/i }),
      );

      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledTimes(1);
      });

      const status = await screen.findByRole("status");
      expect(status).toHaveTextContent(OPTOUT_NEUTRAL_MESSAGE);
    } finally {
      if (prevVipEnabled === undefined) {
        delete process.env.VIP_ENABLED;
      } else {
        process.env.VIP_ENABLED = prevVipEnabled;
      }
      if (prevPublicVipEnabled === undefined) {
        delete process.env.NEXT_PUBLIC_VIP_ENABLED;
      } else {
        process.env.NEXT_PUBLIC_VIP_ENABLED = prevPublicVipEnabled;
      }
    }
  });
});
