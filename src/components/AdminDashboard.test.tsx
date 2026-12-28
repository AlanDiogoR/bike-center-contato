import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { metadata as adminMetadata } from "@/app/admin/layout";
import * as adminAuth from "@/lib/admin-auth";
import { MANDATORY_OPT_OUT_PHRASE } from "@/lib/admin-crm";
import type { VipLead } from "@/lib/vip-leads";
import { AdminDashboard } from "./AdminDashboard";

const replaceMock = vi.fn();
const mockRouter = {
  replace: replaceMock,
};

vi.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
}));

const SAMPLE_SESSION: adminAuth.AdminSession = {
  accessToken: "tok-admin",
  refreshToken: "ref-admin",
  expiresAt: Date.now() + 3600_000,
  email: adminAuth.ADMIN_ALLOWED_EMAIL,
  userId: "u-admin",
};

const SAMPLE_LEADS: VipLead[] = [
  {
    id: "lead-active-1",
    nome: "Maria Silva",
    whatsapp_e164: "+5514998765432",
    interesse: "bike",
    consent_at: "2026-12-20T10:00:00.000Z",
    consent_text_version: "vip-v1-2026-11-21",
    utm_source: "instagram",
    utm_medium: "stories",
    utm_campaign: "natal",
    opted_out_at: null,
    created_at: "2026-12-20T10:00:00.000Z",
  },
  {
    id: "lead-optout-2",
    nome: "João OptOut",
    whatsapp_e164: "+5514991112222",
    interesse: "moto",
    consent_at: "2026-12-18T10:00:00.000Z",
    consent_text_version: "vip-v1-2026-11-21",
    utm_source: "placa",
    utm_medium: "nfc",
    utm_campaign: "balcao",
    opted_out_at: "2026-12-22T10:00:00.000Z",
    created_at: "2026-12-18T10:00:00.000Z",
  },
];

describe("AdminDashboard e metadata /admin", () => {
  beforeEach(() => {
    replaceMock.mockReset();
    vi.restoreAllMocks();
  });

  it("define robots noindex e nofollow em /admin/layout.tsx", () => {
    expect(adminMetadata.robots).toEqual({
      index: false,
      follow: false,
    });
  });

  it("sem sessão redireciona para /admin/login sem exibir nenhum lead", async () => {
    vi.spyOn(adminAuth, "getValidAdminSession").mockResolvedValue(null);
    const fetchSpy = vi.spyOn(adminAuth, "fetchAdminLeads");

    render(<AdminDashboard />);

    await waitFor(() => {
      expect(replaceMock).toHaveBeenCalledWith("/admin/login");
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.queryByText("Maria Silva")).not.toBeInTheDocument();
  });

  it("bloqueia UI se a sessão tiver e-mail diferente do admin", async () => {
    vi.spyOn(adminAuth, "getValidAdminSession").mockResolvedValue({
      ...SAMPLE_SESSION,
      email: "outro@example.com",
    });
    const fetchSpy = vi.spyOn(adminAuth, "fetchAdminLeads");

    render(<AdminDashboard />);

    expect(await screen.findByText(/Acesso negado/i)).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("exibe aviso de transmissão, exclui opt-out da lista wa.me, permite marcar SAIR com confirmação e gera link wa.me com UTM e frase LGPD", async () => {
    vi.spyOn(adminAuth, "getValidAdminSession").mockResolvedValue(
      SAMPLE_SESSION,
    );
    vi.spyOn(adminAuth, "fetchAdminLeads").mockResolvedValue({
      ok: true,
      data: SAMPLE_LEADS,
    });
    const patchSpy = vi
      .spyOn(adminAuth, "markLeadOptedOut")
      .mockResolvedValue({
        ok: true,
        data: {
          ...SAMPLE_LEADS[0],
          opted_out_at: "2026-12-27T12:00:00.000Z",
        },
      });

    render(<AdminDashboard />);

    expect(
      await screen.findByRole("heading", { name: /CRM Lista VIP/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/só entrega mensagens para clientes que salvaram/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Baixar CSV \(Lote 1\)/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Baixar \.vcf \(Lote 1\)/i }),
    ).toBeInTheDocument();

    // Status padrão = Ativos: só Maria aparece, João OptOut não aparece
    expect(screen.getAllByText("Maria Silva").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("João OptOut")).not.toBeInTheDocument();

    // Link wa.me contém UTM e frase obrigatória LGPD
    const sendLink = screen.getByRole("link", { name: "Enviar 1 a 1" });
    const waHref = sendLink.getAttribute("href") ?? "";
    expect(waHref).toMatch(/^https:\/\/wa\.me\/5514998765432\?/);
    const decodedText = new URL(waHref).searchParams.get("text") ?? "";
    expect(decodedText).toContain("utm_source=whatsapp");
    expect(decodedText).toContain("utm_medium=vip");
    expect(decodedText).toContain(MANDATORY_OPT_OUT_PHRASE);

    // Filtra para Opt-out -> vê João OptOut, mas NÃO há botão Enviar 1 a 1 nem lotes
    fireEvent.change(screen.getByLabelText("Filtrar por status"), {
      target: { value: "optout" },
    });
    expect(screen.getByText("João OptOut")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Enviar 1 a 1" })).not.toBeInTheDocument();

    // Volta para Ativos e marca SAIR manualmente com confirmação
    fireEvent.change(screen.getByLabelText("Filtrar por status"), {
      target: { value: "ativos" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Marcar SAIR" }));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText(/Maria Silva/i)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirmar SAIR" }));

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith(SAMPLE_SESSION, "lead-active-1");
    });

    expect(
      await screen.findByText(/Opt-out \(SAIR\) registrado para Maria Silva/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Enviar 1 a 1" })).not.toBeInTheDocument();
  });
});
