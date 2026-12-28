import { describe, expect, it } from "vitest";
import type { VipLead } from "@/lib/vip-leads";
import {
  DEFAULT_DISPATCH_TEMPLATES,
  MANDATORY_OPT_OUT_PHRASE,
  WHATSAPP_BROADCAST_BATCH_SIZE,
  buildBroadcastCsv,
  buildBroadcastVcard,
  buildLeadWhatsAppUrl,
  buildTrackedVipUrl,
  ensureOptOutNotice,
  escapeCsvField,
  filterAdminLeads,
  formatE164Display,
  sanitizeCampaignSlug,
  sanitizeCsvCell,
  splitIntoBroadcastBatches,
} from "./admin-crm";

function makeLead(overrides: Partial<VipLead> = {}): VipLead {
  return {
    id: "lead-1",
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
    ...overrides,
  };
}

describe("admin-crm — proteção CSV injection e BOM", () => {
  it("neutraliza fórmulas iniciadas por =, +, -, @, TAB e CR (inclusive após espaços)", () => {
    expect(sanitizeCsvCell("=CMD|' /C calc'!A0")).toBe("'=CMD|' /C calc'!A0");
    expect(sanitizeCsvCell("+5514998765432")).toBe("'+5514998765432");
    expect(sanitizeCsvCell("-10+20")).toBe("'-10+20");
    expect(sanitizeCsvCell("@SUM(1+1)")).toBe("'@SUM(1+1)");
    expect(sanitizeCsvCell("\t=1+1")).toBe("'\t=1+1");
    expect(sanitizeCsvCell("\r=1+1")).toBe("'\r=1+1");
    expect(sanitizeCsvCell("   =HYPERLINK('http://evil')")).toBe(
      "'   =HYPERLINK('http://evil')",
    );
    expect(sanitizeCsvCell("Maria Silva")).toBe("Maria Silva");
    expect(escapeCsvField('=1+1,"teste"')).toBe('"\'=1+1,""teste"""');
  });

  it("gera CSV UTF-8 com BOM, exclui opt-out/sem consentimento e protege todas as células", () => {
    const activeInjection = makeLead({
      id: "1",
      nome: "=SUM(A1:A2)",
      utm_campaign: "@evil",
    });
    const optedOut = makeLead({
      id: "2",
      nome: "OptOut User",
      whatsapp_e164: "+5514991112222",
      opted_out_at: "2026-12-22T12:00:00.000Z",
    });
    const noConsent = makeLead({
      id: "3",
      nome: "Sem Consentimento",
      whatsapp_e164: "+5514993334444",
      consent_at: null,
    });

    const csv = buildBroadcastCsv([activeInjection, optedOut, noConsent], 0, 1);

    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("'=SUM(A1:A2)");
    expect(csv).toContain("'+5514998765432");
    expect(csv).toContain("5514998765432");
    expect(csv).toContain("'@evil");
    expect(csv).toContain("Lote 1/1");
    expect(csv).not.toContain("OptOut User");
    expect(csv).not.toContain("991112222");
    expect(csv).not.toContain("Sem Consentimento");
    expect(csv).not.toContain("993334444");
  });
});

describe("admin-crm — lotes <= 256 e vCard", () => {
  it("divide listas em lotes de no máximo 256 contatos", () => {
    expect(WHATSAPP_BROADCAST_BATCH_SIZE).toBe(256);
    expect(splitIntoBroadcastBatches([])).toEqual([]);
    expect(splitIntoBroadcastBatches([1]).map((b) => b.length)).toEqual([1]);
    expect(
      splitIntoBroadcastBatches(Array.from({ length: 256 }, (_, i) => i)).map(
        (b) => b.length,
      ),
    ).toEqual([256]);
    expect(
      splitIntoBroadcastBatches(Array.from({ length: 257 }, (_, i) => i)).map(
        (b) => b.length,
      ),
    ).toEqual([256, 1]);
    expect(
      splitIntoBroadcastBatches(Array.from({ length: 520 }, (_, i) => i)).map(
        (b) => b.length,
      ),
    ).toEqual([256, 256, 8]);
    expect(() => splitIntoBroadcastBatches([1], 0)).toThrow(RangeError);
  });

  it("gera vCard 3.0 com CRLF excluindo leads com opt-out ou sem consentimento", () => {
    const vcf = buildBroadcastVcard(
      [
        makeLead({ id: "1", nome: "João; Silva, Jr", interesse: "moto" }),
        makeLead({
          id: "2",
          nome: "Excluído",
          whatsapp_e164: "+5514995556666",
          opted_out_at: "2026-12-23T00:00:00.000Z",
        }),
        makeLead({
          id: "3",
          nome: "Sem Consent",
          whatsapp_e164: "+5514997778888",
          consent_at: null,
        }),
      ],
      "Lote 1/2",
    );

    expect(vcf).toContain("BEGIN:VCARD\r\n");
    expect(vcf).toContain("FN:VIP João\\; Silva\\, Jr (moto)\r\n");
    expect(vcf).toContain("TEL;TYPE=CELL:+5514998765432\r\n");
    expect(vcf).toContain("CATEGORIES:VIP Bike Center,Lote 1/2\r\n");
    expect(vcf).not.toMatch(/(?<!\r)\n/);
    expect(vcf).not.toContain("Excluído");
    expect(vcf).not.toContain("Sem Consent");
  });
});

describe("admin-crm — filtros e geração de URL wa.me com UTM e LGPD", () => {
  it("filtra por interesse, status, período e busca por nome ou telefone", () => {
    const now = new Date("2026-12-28T00:00:00.000Z");
    const leads: VipLead[] = [
      makeLead({
        id: "recent-moto",
        nome: "Carlos Souza",
        whatsapp_e164: "+5514991110001",
        interesse: "moto",
        created_at: "2026-12-25T00:00:00.000Z",
      }),
      makeLead({
        id: "old-bike",
        nome: "Ana Lima",
        whatsapp_e164: "+5514992220002",
        interesse: "bike",
        created_at: "2026-10-01T00:00:00.000Z",
      }),
      makeLead({
        id: "optout-ambos",
        nome: "Pedro Optout",
        whatsapp_e164: "+5514993330003",
        interesse: "ambos",
        opted_out_at: "2026-12-26T00:00:00.000Z",
        created_at: "2026-12-24T00:00:00.000Z",
      }),
    ];

    expect(
      filterAdminLeads(
        leads,
        { interesse: "moto", status: "ativos", periodo: "7d", busca: "" },
        now,
      ).map((l) => l.id),
    ).toEqual(["recent-moto"]);

    expect(
      filterAdminLeads(
        leads,
        { interesse: "todos", status: "optout", periodo: "todos", busca: "" },
        now,
      ).map((l) => l.id),
    ).toEqual(["optout-ambos"]);

    expect(
      filterAdminLeads(
        leads,
        {
          interesse: "todos",
          status: "todos",
          periodo: "todos",
          busca: "(14) 99222-0002",
        },
        now,
      ).map((l) => l.id),
    ).toEqual(["old-bike"]);
  });

  it("gera templates e URLs wa.me sempre com UTM whatsapp/vip e frase obrigatória de SAIR, bloqueando opt-out", () => {
    for (const tpl of DEFAULT_DISPATCH_TEMPLATES) {
      expect(tpl.body).toContain(MANDATORY_OPT_OUT_PHRASE);
    }

    expect(sanitizeCampaignSlug("Ofertas Verão 2026!")).toBe(
      "ofertas-verao-2026",
    );
    expect(
      buildTrackedVipUrl("https://contatobikecenter.netlify.app", "Natal 2026"),
    ).toBe(
      "https://contatobikecenter.netlify.app/?utm_source=whatsapp&utm_medium=vip&utm_campaign=natal-2026",
    );
    expect(ensureOptOutNotice("Oi!")).toContain(MANDATORY_OPT_OUT_PHRASE);

    const active = makeLead({ nome: "Maria Silva", whatsapp_e164: "+5514998765432" });
    const waUrl = buildLeadWhatsAppUrl(
      active,
      "Oi {nome}, confira nossas ofertas!",
      {
        siteUrl: "https://contatobikecenter.netlify.app",
        campaignSlug: "Black Friday",
      },
    );
    expect(waUrl).not.toBeNull();
    const parsed = new URL(waUrl!);
    expect(parsed.origin).toBe("https://wa.me");
    expect(parsed.pathname).toBe("/5514998765432");
    const text = parsed.searchParams.get("text") ?? "";
    expect(text).toContain("Oi Maria");
    expect(text).toContain(
      "https://contatobikecenter.netlify.app/?utm_source=whatsapp&utm_medium=vip&utm_campaign=black-friday",
    );
    expect(text).toContain(MANDATORY_OPT_OUT_PHRASE);

    const optedOut = makeLead({ opted_out_at: "2026-12-27T00:00:00.000Z" });
    expect(
      buildLeadWhatsAppUrl(optedOut, "Oi {nome}", {
        siteUrl: "https://contatobikecenter.netlify.app",
        campaignSlug: "teste",
      }),
    ).toBeNull();

    const noConsent = makeLead({ consent_at: null });
    expect(
      buildLeadWhatsAppUrl(noConsent, "Oi {nome}", {
        siteUrl: "https://contatobikecenter.netlify.app",
        campaignSlug: "teste",
      }),
    ).toBeNull();

    expect(formatE164Display("+5514998765432")).toBe("(14) 99876-5432");
    expect(formatE164Display("+551433821234")).toBe("(14) 3382-1234");
  });
});
