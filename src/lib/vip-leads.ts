import type { VipInteresse } from "@/lib/vip";

export interface VipLead {
  id: string;
  nome: string;
  whatsapp_e164: string;
  interesse: VipInteresse;
  consent_at: string | null;
  consent_text_version: string;
  utm_source: string | null;
  utm_medium?: string | null;
  utm_campaign: string | null;
  opted_out_at: string | null;
  created_at: string;
}

export const ACTIVE_VIP_LEADS_QUERY_FILTERS = {
  consent_at: "not.is.null",
  opted_out_at: "is.null",
} as const;

export function isActiveVipLead(
  lead: Pick<VipLead, "consent_at" | "opted_out_at">,
): boolean {
  return (
    typeof lead.consent_at === "string" &&
    lead.consent_at.trim().length > 0 &&
    lead.opted_out_at === null
  );
}

export function filterActiveVipLeads<
  T extends Pick<VipLead, "consent_at" | "opted_out_at">,
>(leads: readonly T[]): T[] {
  return leads.filter(isActiveVipLead);
}

export function buildActiveLeadsPostgrestQuery(
  extraParams?: Record<string, string>,
): URLSearchParams {
  const params = new URLSearchParams();
  if (extraParams) {
    for (const [key, value] of Object.entries(extraParams)) {
      params.set(key, value);
    }
  }
  // Sempre impõe consent_at preenchido e opted_out_at nulo (LGPD),
  // impedindo sobrescrita acidental por parâmetros extras.
  params.set("consent_at", ACTIVE_VIP_LEADS_QUERY_FILTERS.consent_at);
  params.set("opted_out_at", ACTIVE_VIP_LEADS_QUERY_FILTERS.opted_out_at);
  if (!params.has("order")) {
    params.set("order", "created_at.desc");
  }
  return params;
}
