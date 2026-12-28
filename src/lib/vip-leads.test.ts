import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ACTIVE_VIP_LEADS_QUERY_FILTERS,
  buildActiveLeadsPostgrestQuery,
  filterActiveVipLeads,
  isActiveVipLead,
  type VipLead,
} from "./vip-leads";

function makeLead(overrides: Partial<VipLead> = {}): VipLead {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    nome: "Maria Silva",
    whatsapp_e164: "+5514998765432",
    interesse: "bike",
    consent_at: "2026-12-01T12:00:00.000Z",
    consent_text_version: "vip-v1-2026-11-21",
    utm_source: "instagram",
    utm_medium: "stories",
    utm_campaign: "natal",
    opted_out_at: null,
    created_at: "2026-12-01T12:00:00.000Z",
    ...overrides,
  };
}

describe("vip-leads — contrato de leads ativos (LGPD)", () => {
  it("inclui somente leads com consent_at válido e opted_out_at nulo", () => {
    const active = makeLead({ id: "active-1" });
    const optedOut = makeLead({
      id: "optout-1",
      opted_out_at: "2026-12-10T10:00:00.000Z",
    });
    const noConsent = makeLead({
      id: "no-consent-1",
      consent_at: null,
      opted_out_at: null,
    });
    const blankConsent = makeLead({
      id: "blank-consent-1",
      consent_at: "   ",
      opted_out_at: null,
    });

    expect(isActiveVipLead(active)).toBe(true);
    expect(isActiveVipLead(optedOut)).toBe(false);
    expect(isActiveVipLead(noConsent)).toBe(false);
    expect(isActiveVipLead(blankConsent)).toBe(false);

    const filtered = filterActiveVipLeads([
      active,
      optedOut,
      noConsent,
      blankConsent,
    ]);
    expect(filtered.map((lead) => lead.id)).toEqual(["active-1"]);
  });

  it("sempre impõe consent_at=not.is.null e opted_out_at=is.null na query PostgREST", () => {
    const params = buildActiveLeadsPostgrestQuery({
      select: "id,nome,whatsapp_e164",
      interesse: "eq.moto",
    });
    expect(params.get("consent_at")).toBe(
      ACTIVE_VIP_LEADS_QUERY_FILTERS.consent_at,
    );
    expect(params.get("opted_out_at")).toBe(
      ACTIVE_VIP_LEADS_QUERY_FILTERS.opted_out_at,
    );
    expect(params.get("order")).toBe("created_at.desc");
    expect(params.get("interesse")).toBe("eq.moto");

    const attemptOverride = buildActiveLeadsPostgrestQuery({
      consent_at: "is.null",
      opted_out_at: "not.is.null",
      order: "nome.asc",
    });
    expect(attemptOverride.get("consent_at")).toBe("not.is.null");
    expect(attemptOverride.get("opted_out_at")).toBe("is.null");
    expect(attemptOverride.get("order")).toBe("nome.asc");
  });

  it("contrato da migration 20261228000000_vip_leads_hardening.sql mantém revogação, índice parcial e RLS estrita", () => {
    const sqlPath = path.resolve(
      __dirname,
      "../../supabase/migrations/20261228000000_vip_leads_hardening.sql",
    );
    const sql = readFileSync(sqlPath, "utf8");

    expect(sql).toMatch(
      /to_regprocedure\('public\.vip_lead_signup\(text,text,text,text,text,text\)'\)/i,
    );
    expect(sql).toMatch(/revoke all on function public\.vip_lead_signup/i);
    expect(sql).toMatch(/from public, anon, authenticated/i);
    expect(sql).toMatch(/to service_role/i);
    expect(sql).toMatch(
      /add column if not exists opted_out_at timestamptz null/i,
    );
    expect(sql).toMatch(
      /create index if not exists vip_leads_active_created_at_idx[\s\S]*where opted_out_at is null/i,
    );
    expect(sql).toMatch(/alter table public\.vip_leads enable row level security/i);
    expect(sql).toMatch(/alter table public\.vip_leads force row level security/i);
    expect(sql).toMatch(/public\.is_vip_admin\(\)/i);
    expect(sql).not.toMatch(/auth\.jwt|user_metadata/i);
  });
});
