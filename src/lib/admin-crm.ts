import { filterActiveVipLeads, isActiveVipLead, type VipLead } from "@/lib/vip-leads";
import type { VipInteresse } from "@/lib/vip";

export const WHATSAPP_BROADCAST_BATCH_SIZE = 256;

export const MANDATORY_OPT_OUT_PHRASE =
  "Responda SAIR para não receber mais";

export interface DispatchTemplate {
  id: string;
  label: string;
  defaultSlug: string;
  body: string;
}

export const DEFAULT_DISPATCH_TEMPLATES: readonly DispatchTemplate[] = [
  {
    id: "moto",
    label: "Ofertas de Moto",
    defaultSlug: "ofertas-moto",
    body: `Olá {nome}! Chegaram novidades e condições especiais em motos, peças e acessórios na Bike Center Fartura.\nConfira: {link}\n\n${MANDATORY_OPT_OUT_PHRASE}.`,
  },
  {
    id: "bike",
    label: "Ofertas de Bike",
    defaultSlug: "ofertas-bike",
    body: `Olá {nome}! Separamos ofertas de bicicletas e acessórios na Bike Center Fartura.\nConfira: {link}\n\n${MANDATORY_OPT_OUT_PHRASE}.`,
  },
  {
    id: "novidades",
    label: "Novidades e Oficina",
    defaultSlug: "novidades-oficina",
    body: `Olá {nome}! Temos novidades na loja e horários abertos na oficina da Bike Center Fartura.\nAcesse: {link}\n\n${MANDATORY_OPT_OUT_PHRASE}.`,
  },
  {
    id: "personalizado",
    label: "Personalizado",
    defaultSlug: "vip-campanha",
    body: `Olá {nome}! Passando para compartilhar uma novidade da Bike Center Fartura.\n{link}\n\n${MANDATORY_OPT_OUT_PHRASE}.`,
  },
] as const;

export type AdminInteresseFilter = "todos" | VipInteresse;
export type AdminStatusFilter = "ativos" | "optout" | "todos";
export type AdminPeriodFilter = "todos" | "7d" | "30d" | "90d";

export interface AdminLeadFilters {
  interesse: AdminInteresseFilter;
  status: AdminStatusFilter;
  periodo: AdminPeriodFilter;
  busca: string;
}

export function filterAdminLeads(
  leads: readonly VipLead[],
  filters: AdminLeadFilters,
  now: Date = new Date(),
): VipLead[] {
  const query = filters.busca.trim().toLowerCase();
  const queryDigits = query.replace(/\D/g, "");
  const days =
    filters.periodo === "7d"
      ? 7
      : filters.periodo === "30d"
        ? 30
        : filters.periodo === "90d"
          ? 90
          : null;
  const cutoffMs =
    days !== null ? now.getTime() - days * 24 * 60 * 60 * 1000 : null;

  return leads.filter((lead) => {
    if (
      filters.interesse !== "todos" &&
      lead.interesse !== filters.interesse
    ) {
      return false;
    }

    const active = isActiveVipLead(lead);
    if (filters.status === "ativos" && !active) return false;
    if (filters.status === "optout" && lead.opted_out_at === null) return false;

    if (cutoffMs !== null) {
      const createdMs = Date.parse(lead.created_at);
      if (!Number.isFinite(createdMs) || createdMs < cutoffMs) {
        return false;
      }
    }

    if (query) {
      const matchesName = lead.nome.toLowerCase().includes(query);
      const phoneDigits = lead.whatsapp_e164.replace(/\D/g, "");
      const matchesPhone =
        lead.whatsapp_e164.toLowerCase().includes(query) ||
        (queryDigits.length > 0 && phoneDigits.includes(queryDigits));
      if (!matchesName && !matchesPhone) {
        return false;
      }
    }

    return true;
  });
}

export function splitIntoBroadcastBatches<T>(
  items: readonly T[],
  maxPerBatch: number = WHATSAPP_BROADCAST_BATCH_SIZE,
): T[][] {
  if (!Number.isInteger(maxPerBatch) || maxPerBatch < 1) {
    throw new RangeError("maxPerBatch deve ser um inteiro positivo.");
  }
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += maxPerBatch) {
    batches.push(items.slice(i, i + maxPerBatch));
  }
  return batches;
}

const CSV_FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

/**
 * Mitiga CSV Injection (Excel / LibreOffice / Google Sheets):
 * prefixa com apóstrofo valores iniciados por =, +, -, @, TAB ou CR
 * (inclusive após espaços iniciais).
 */
export function sanitizeCsvCell(value: string | null | undefined): string {
  const raw = value ?? "";
  if (raw.length === 0) return "";
  if (CSV_FORMULA_PREFIX_RE.test(raw) || CSV_FORMULA_PREFIX_RE.test(raw.trimStart())) {
    return `'${raw}`;
  }
  return raw;
}

export function escapeCsvField(value: string | null | undefined): string {
  const safe = sanitizeCsvCell(value);
  if (/[",\n\r;]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

const CSV_BOM = "\uFEFF";
const CRLF = "\r\n";

export function buildBroadcastCsv(
  leads: readonly VipLead[],
  batchIndex: number,
  totalBatches: number,
): string {
  // Defesa em profundidade: opt-out e leads sem consent_at NUNCA entram no CSV
  const activeLeads = filterActiveVipLeads(leads);
  const batchLabel = `Lote ${batchIndex + 1}/${Math.max(1, totalBatches)}`;
  const header = [
    "Nome",
    "WhatsApp",
    "TelefoneDigitos",
    "Interesse",
    "ConsentAt",
    "ConsentVersion",
    "UTMSource",
    "UTMMedium",
    "UTMCampaign",
    "Lote",
  ].join(",");

  const lines = activeLeads.map((lead) =>
    [
      lead.nome,
      lead.whatsapp_e164,
      lead.whatsapp_e164.replace(/\D/g, ""),
      lead.interesse,
      lead.consent_at ?? "",
      lead.consent_text_version,
      lead.utm_source ?? "",
      lead.utm_medium ?? "",
      lead.utm_campaign ?? "",
      batchLabel,
    ]
      .map(escapeCsvField)
      .join(","),
  );

  return CSV_BOM + [header, ...lines].join(CRLF) + CRLF;
}

function escapeVcardText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

export function buildBroadcastVcard(
  leads: readonly VipLead[],
  batchLabel?: string,
): string {
  // Defesa em profundidade: opt-out e leads sem consent_at NUNCA entram no vCard
  const activeLeads = filterActiveVipLeads(leads);
  const cleanBatch = batchLabel ? escapeVcardText(batchLabel) : "";

  return activeLeads
    .map((lead) => {
      const displayName = escapeVcardText(
        `VIP ${lead.nome.trim()} (${lead.interesse})`,
      );
      const categories = cleanBatch
        ? `VIP Bike Center,${cleanBatch}`
        : "VIP Bike Center";
      return (
        "BEGIN:VCARD" +
        CRLF +
        "VERSION:3.0" +
        CRLF +
        "N:;" +
        displayName +
        ";;;" +
        CRLF +
        "FN:" +
        displayName +
        CRLF +
        "TEL;TYPE=CELL:" +
        lead.whatsapp_e164 +
        CRLF +
        "CATEGORIES:" +
        categories +
        CRLF +
        "END:VCARD" +
        CRLF
      );
    })
    .join("");
}

export function sanitizeCampaignSlug(raw: string): string {
  const normalized = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9_-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "")
    .slice(0, 64);
  return normalized || "vip";
}

export function buildTrackedVipUrl(
  baseSiteUrl: string,
  campaignSlug: string,
): string {
  let origin = "https://contatobikecenter.netlify.app";
  try {
    origin = new URL(baseSiteUrl).origin;
  } catch {
    // Mantém fallback padrão
  }
  const slug = sanitizeCampaignSlug(campaignSlug);
  const params = new URLSearchParams({
    utm_source: "whatsapp",
    utm_medium: "vip",
    utm_campaign: slug,
  });
  return `${origin}/?${params.toString()}`;
}

export function ensureOptOutNotice(message: string): string {
  const trimmed = message.trim();
  if (trimmed.toLowerCase().includes(MANDATORY_OPT_OUT_PHRASE.toLowerCase())) {
    return trimmed;
  }
  if (!trimmed) {
    return `${MANDATORY_OPT_OUT_PHRASE}.`;
  }
  return `${trimmed}\n\n${MANDATORY_OPT_OUT_PHRASE}.`;
}

export function composeLeadMessage(
  lead: Pick<VipLead, "nome">,
  template: string,
  options: { siteUrl: string; campaignSlug: string },
): string {
  const firstName = lead.nome.trim().split(/\s+/)[0] || lead.nome.trim();
  const trackedUrl = buildTrackedVipUrl(options.siteUrl, options.campaignSlug);
  const hasLinkToken = template.includes("{link}");
  let rendered = template
    .replaceAll("{nome}", firstName)
    .replaceAll("{link}", trackedUrl)
    .trim();

  if (!hasLinkToken) {
    rendered = rendered ? `${rendered}\n${trackedUrl}` : trackedUrl;
  }
  return ensureOptOutNotice(rendered);
}

export function buildLeadWhatsAppUrl(
  lead: VipLead,
  template: string,
  options: { siteUrl: string; campaignSlug: string },
): string | null {
  // Defesa em profundidade: NUNCA gera link wa.me para lead com opt-out ou sem consent_at
  if (!isActiveVipLead(lead)) {
    return null;
  }
  const phoneDigits = lead.whatsapp_e164.replace(/^\+/, "").replace(/\D/g, "");
  if (!phoneDigits) return null;
  const text = composeLeadMessage(lead, template, options);
  const params = new URLSearchParams({ text });
  return `https://wa.me/${phoneDigits}?${params.toString()}`;
}

export function formatE164Display(e164: string): string {
  const digits = e164.replace(/\D/g, "");
  const mobile = digits.match(/^55(\d{2})(\d{5})(\d{4})$/);
  if (mobile) {
    return `(${mobile[1]}) ${mobile[2]}-${mobile[3]}`;
  }
  const landline = digits.match(/^55(\d{2})(\d{4})(\d{4})$/);
  if (landline) {
    return `(${landline[1]}) ${landline[2]}-${landline[3]}`;
  }
  return e164;
}

export function formatDatePtBr(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}
