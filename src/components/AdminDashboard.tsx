"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  clearStoredAdminSession,
  fetchAdminLeads,
  getValidAdminSession,
  isAllowedAdminEmail,
  markLeadOptedOut,
  signOutAdmin,
  type AdminSession,
} from "@/lib/admin-auth";
import {
  DEFAULT_DISPATCH_TEMPLATES,
  MANDATORY_OPT_OUT_PHRASE,
  WHATSAPP_BROADCAST_BATCH_SIZE,
  buildBroadcastCsv,
  buildBroadcastVcard,
  buildLeadWhatsAppUrl,
  buildTrackedVipUrl,
  composeLeadMessage,
  filterAdminLeads,
  formatDatePtBr,
  formatE164Display,
  sanitizeCampaignSlug,
  splitIntoBroadcastBatches,
  type AdminInteresseFilter,
  type AdminPeriodFilter,
  type AdminStatusFilter,
} from "@/lib/admin-crm";
import { PHONE_CLARO, formatBrMobileDisplay, store } from "@/lib/links";
import { siteUrl } from "@/lib/site";
import { filterActiveVipLeads, isActiveVipLead, type VipLead } from "@/lib/vip-leads";

function triggerDownload(content: string, filename: string, mime: string) {
  if (typeof document === "undefined" || typeof URL.createObjectURL !== "function") {
    return;
  }
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  if (typeof URL.revokeObjectURL === "function") {
    URL.revokeObjectURL(url);
  }
}

export function AdminDashboard() {
  const router = useRouter();

  const [session, setSession] = useState<AdminSession | null>(null);
  const [authState, setAuthState] = useState<
    "checking" | "authorized" | "denied"
  >("checking");
  const [leads, setLeads] = useState<VipLead[]>([]);
  const [loadingLeads, setLoadingLeads] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [feedbackMsg, setFeedbackMsg] = useState("");

  // Filtros
  const [interesse, setInteresse] = useState<AdminInteresseFilter>("todos");
  const [status, setStatus] = useState<AdminStatusFilter>("ativos");
  const [periodo, setPeriodo] = useState<AdminPeriodFilter>("todos");
  const [busca, setBusca] = useState("");

  // Confirmação de opt-out manual
  const [confirmLead, setConfirmLead] = useState<VipLead | null>(null);
  const [savingOptOut, setSavingOptOut] = useState(false);

  // Disparo reserva wa.me 1 a 1
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>(
    DEFAULT_DISPATCH_TEMPLATES[0].id,
  );
  const [templateBody, setTemplateBody] = useState<string>(
    DEFAULT_DISPATCH_TEMPLATES[0].body,
  );
  const [campaignSlug, setCampaignSlug] = useState<string>(
    DEFAULT_DISPATCH_TEMPLATES[0].defaultSlug,
  );
  const [sentIds, setSentIds] = useState<Set<string>>(() => new Set());

  const loadLeads = useCallback(
    async (activeSession: AdminSession) => {
      setLoadingLeads(true);
      setErrorMsg("");
      try {
        const res = await fetchAdminLeads(activeSession);
        if (!res.ok) {
          if (res.error === "sessao_expirada") {
            clearStoredAdminSession();
            router.replace("/admin/login");
            return;
          }
          if (res.error === "email_nao_autorizado") {
            clearStoredAdminSession();
            setAuthState("denied");
            return;
          }
          setErrorMsg(res.message);
          return;
        }
        setLeads(res.data);
      } finally {
        setLoadingLeads(false);
      }
    },
    [router],
  );

  useEffect(() => {
    let mounted = true;
    async function bootstrap() {
      const current = await getValidAdminSession();
      if (!mounted) return;
      if (!current) {
        router.replace("/admin/login");
        return;
      }
      if (!isAllowedAdminEmail(current.email)) {
        clearStoredAdminSession();
        setAuthState("denied");
        return;
      }
      setSession(current);
      setAuthState("authorized");
      await loadLeads(current);
    }
    void bootstrap();
    return () => {
      mounted = false;
    };
  }, [router, loadLeads]);

  const activeLeads = useMemo(() => filterActiveVipLeads(leads), [leads]);
  const optOutCount = useMemo(
    () => leads.filter((lead) => lead.opted_out_at !== null).length,
    [leads],
  );
  const interesseCounts = useMemo(() => {
    const counts = { moto: 0, bike: 0, ambos: 0 };
    for (const lead of activeLeads) {
      counts[lead.interesse] += 1;
    }
    return counts;
  }, [activeLeads]);

  const filteredLeads = useMemo(
    () => filterAdminLeads(leads, { interesse, status, periodo, busca }),
    [leads, interesse, status, periodo, busca],
  );

  // Lotes de transmissão sempre restritos aos leads ativos (<= 256)
  const broadcastEligible = useMemo(
    () => filterActiveVipLeads(filteredLeads),
    [filteredLeads],
  );
  const broadcastBatches = useMemo(
    () => splitIntoBroadcastBatches(broadcastEligible, WHATSAPP_BROADCAST_BATCH_SIZE),
    [broadcastEligible],
  );

  // Disparo reserva wa.me 1 a 1 também restrito aos leads ativos
  const trackedUrlPreview = useMemo(
    () => buildTrackedVipUrl(siteUrl, campaignSlug),
    [campaignSlug],
  );
  const messagePreview = useMemo(
    () =>
      composeLeadMessage(
        { nome: "Cliente" },
        templateBody,
        { siteUrl, campaignSlug },
      ),
    [templateBody, campaignSlug],
  );

  function handleTemplateChange(nextId: string) {
    setSelectedTemplateId(nextId);
    const tpl = DEFAULT_DISPATCH_TEMPLATES.find((item) => item.id === nextId);
    if (tpl) {
      setTemplateBody(tpl.body);
      setCampaignSlug(tpl.defaultSlug);
    }
  }

  function handleDownloadCsv(batchLeads: VipLead[], index: number) {
    const csv = buildBroadcastCsv(batchLeads, index, broadcastBatches.length);
    const slug = sanitizeCampaignSlug(campaignSlug);
    triggerDownload(
      csv,
      `vip-transmissao-${slug}-lote-${index + 1}.csv`,
      "text/csv;charset=utf-8",
    );
  }

  function handleDownloadVcard(batchLeads: VipLead[], index: number) {
    const label = `Lote ${index + 1}/${Math.max(1, broadcastBatches.length)}`;
    const vcf = buildBroadcastVcard(batchLeads, label);
    const slug = sanitizeCampaignSlug(campaignSlug);
    triggerDownload(
      vcf,
      `vip-transmissao-${slug}-lote-${index + 1}.vcf`,
      "text/vcard;charset=utf-8",
    );
  }

  async function handleConfirmOptOut() {
    if (!session || !confirmLead) return;
    setSavingOptOut(true);
    setErrorMsg("");
    setFeedbackMsg("");
    try {
      const res = await markLeadOptedOut(session, confirmLead.id);
      if (!res.ok) {
        if (res.error === "sessao_expirada") {
          clearStoredAdminSession();
          router.replace("/admin/login");
          return;
        }
        setErrorMsg(res.message);
        return;
      }
      setLeads((prev) =>
        prev.map((item) => (item.id === res.data.id ? res.data : item)),
      );
      setFeedbackMsg(
        `Opt-out (SAIR) registrado para ${confirmLead.nome}. Ele foi removido das exportações e disparos.`,
      );
      setConfirmLead(null);
    } finally {
      setSavingOptOut(false);
    }
  }

  async function handleSignOut() {
    await signOutAdmin(session);
    router.replace("/admin/login");
  }

  if (authState === "checking") {
    return (
      <main className="mx-auto flex min-h-screen max-w-5xl items-center justify-center px-4">
        <p className="text-sm font-semibold text-muted">
          Validando acesso administrativo…
        </p>
      </main>
    );
  }

  if (authState === "denied") {
    return (
      <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-4 text-center">
        <div className="w-full rounded-2xl border border-[#ead7b8] bg-white p-6 shadow-sm">
          <h1 className="font-display text-2xl uppercase text-[#9a3412]">
            Acesso negado
          </h1>
          <p className="mt-2 text-sm text-ink">
            Apenas o e-mail administrador autorizado pode acessar este painel.
          </p>
          <button
            type="button"
            onClick={() => router.replace("/admin/login")}
            className="mt-5 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-pine px-4 py-2.5 text-sm font-bold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            Ir para o login
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:py-8">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#ead7b8] pb-4">
        <div>
          <p className="font-display text-xs uppercase tracking-[0.18em] text-[#9a3412]">
            {store.name}
          </p>
          <h1 className="font-display text-3xl uppercase leading-none text-ink">
            CRM Lista VIP
          </h1>
          <p className="mt-1 text-xs text-muted">
            Sessão: <span className="font-semibold">{session?.email}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => session && void loadLeads(session)}
            disabled={loadingLeads}
            className="inline-flex min-h-10 items-center justify-center rounded-xl border border-[#ead7b8] bg-white px-4 py-2 text-sm font-semibold text-ink disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            {loadingLeads ? "Atualizando…" : "Atualizar"}
          </button>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="inline-flex min-h-10 items-center justify-center rounded-xl bg-ink px-4 py-2 text-sm font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
          >
            Sair
          </button>
        </div>
      </header>

      {errorMsg ? (
        <p
          role="alert"
          className="mt-4 rounded-xl border border-[#9a3412] bg-white px-4 py-3 text-sm font-semibold text-[#9a3412]"
        >
          {errorMsg}
        </p>
      ) : null}

      {feedbackMsg ? (
        <p
          role="status"
          aria-live="polite"
          className="mt-4 rounded-xl border border-pine bg-white px-4 py-3 text-sm font-semibold text-pine"
        >
          {feedbackMsg}
        </p>
      ) : null}

      {/* KPIs */}
      <section
        aria-label="Resumo dos leads"
        className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"
      >
        <div className="rounded-2xl border border-[#ead7b8] bg-white p-4">
          <p className="text-xs font-semibold uppercase text-muted">Total</p>
          <p className="mt-1 font-display text-2xl text-ink">{leads.length}</p>
        </div>
        <div className="rounded-2xl border border-pine/40 bg-white p-4">
          <p className="text-xs font-semibold uppercase text-pine">Ativos</p>
          <p className="mt-1 font-display text-2xl text-pine">
            {activeLeads.length}
          </p>
        </div>
        <div className="rounded-2xl border border-[#ead7b8] bg-white p-4">
          <p className="text-xs font-semibold uppercase text-[#9a3412]">
            Opt-out
          </p>
          <p className="mt-1 font-display text-2xl text-[#9a3412]">
            {optOutCount}
          </p>
        </div>
        <div className="rounded-2xl border border-[#ead7b8] bg-white p-4">
          <p className="text-xs font-semibold uppercase text-muted">Moto</p>
          <p className="mt-1 font-display text-2xl text-ink">
            {interesseCounts.moto}
          </p>
        </div>
        <div className="rounded-2xl border border-[#ead7b8] bg-white p-4">
          <p className="text-xs font-semibold uppercase text-muted">Bike</p>
          <p className="mt-1 font-display text-2xl text-ink">
            {interesseCounts.bike}
          </p>
        </div>
        <div className="rounded-2xl border border-[#ead7b8] bg-white p-4">
          <p className="text-xs font-semibold uppercase text-muted">Ambos</p>
          <p className="mt-1 font-display text-2xl text-ink">
            {interesseCounts.ambos}
          </p>
        </div>
      </section>

      {/* Exportação em Destaque — Transmissão WhatsApp Business (<=256) */}
      <section
        aria-labelledby="export-broadcast-heading"
        className="mt-6 rounded-2xl border-2 border-pine bg-white p-5 shadow-sm"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-display text-xs uppercase tracking-[0.16em] text-pine">
              Canal Principal · Custo Zero
            </p>
            <h2
              id="export-broadcast-heading"
              className="mt-1 font-display text-2xl uppercase text-ink"
            >
              Exportar para Transmissão WhatsApp Business (lotes ≤{" "}
              {WHATSAPP_BROADCAST_BATCH_SIZE})
            </h2>
          </div>
          <span className="rounded-full bg-paper px-3 py-1 text-xs font-bold text-ink">
            {broadcastEligible.length} ativo(s) · {broadcastBatches.length}{" "}
            lote(s)
          </span>
        </div>

        <div className="mt-3 rounded-xl border border-sunset bg-paper px-4 py-3 text-sm font-medium text-ink">
          <strong>Aviso importante:</strong> a lista de transmissão nativa do
          WhatsApp Business só entrega mensagens para clientes que salvaram o
          número da Bike Center ({formatBrMobileDisplay(PHONE_CLARO)}) na
          agenda. Contatos com opt-out (<code>opted_out_at</code>) ou sem{" "}
          <code>consent_at</code> nunca entram na exportação.
        </div>

        {broadcastBatches.length === 0 ? (
          <p className="mt-4 text-sm text-muted">
            Nenhum lead ativo nos filtros atuais para exportar.
          </p>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {broadcastBatches.map((batch, idx) => (
              <div
                key={`batch-${idx}`}
                className="flex flex-col justify-between gap-3 rounded-xl border border-[#ead7b8] bg-paper/60 p-4"
              >
                <div>
                  <p className="text-sm font-bold text-ink">
                    Lote {idx + 1} de {broadcastBatches.length}
                  </p>
                  <p className="text-xs text-muted">
                    {batch.length} contato(s) ativo(s) (limite{" "}
                    {WHATSAPP_BROADCAST_BATCH_SIZE})
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadCsv(batch, idx)}
                    className="inline-flex min-h-10 flex-1 items-center justify-center rounded-xl bg-pine px-3 py-2 text-xs font-bold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                  >
                    Baixar CSV (Lote {idx + 1})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadVcard(batch, idx)}
                    className="inline-flex min-h-10 flex-1 items-center justify-center rounded-xl border border-[#ead7b8] bg-white px-3 py-2 text-xs font-bold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                  >
                    Baixar .vcf (Lote {idx + 1})
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <details className="mt-4 rounded-xl border border-[#ead7b8] bg-paper/40 px-4 py-3 text-sm">
          <summary className="cursor-pointer font-semibold text-ink">
            Passo a passo curto de importação
          </summary>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs text-ink">
            <li>
              Baixe o arquivo <strong>.vcf</strong> (importação direta na agenda
              do celular) ou <strong>.csv</strong> (Google Contatos) do lote
              desejado (máximo {WHATSAPP_BROADCAST_BATCH_SIZE} contatos).
            </li>
            <li>
              Importe os contatos no aparelho que usa o WhatsApp Business da
              Bike Center.
            </li>
            <li>
              No WhatsApp Business, abra <em>Mais opções → Nova transmissão</em>{" "}
              e selecione os contatos do lote (etiquetados como <code>VIP</code>
              ).
            </li>
            <li>
              Inclua sempre a frase <em>&ldquo;{MANDATORY_OPT_OUT_PHRASE}&rdquo;</em>{" "}
              e dê baixa manual aqui em qualquer contato que responder SAIR.
            </li>
          </ol>
        </details>
      </section>

      {/* Filtros + Lista de Leads */}
      <section
        aria-labelledby="leads-list-heading"
        className="mt-6 rounded-2xl border border-[#ead7b8] bg-white p-5 shadow-sm"
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2
            id="leads-list-heading"
            className="font-display text-2xl uppercase text-ink"
          >
            Leads ({filteredLeads.length})
          </h2>
          <div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2 lg:w-auto lg:grid-cols-4">
            <label className="text-xs font-semibold text-muted">
              Interesse
              <select
                aria-label="Filtrar por interesse"
                value={interesse}
                onChange={(e) =>
                  setInteresse(e.target.value as AdminInteresseFilter)
                }
                className="mt-1 h-10 w-full rounded-xl border border-[#ead7b8] bg-paper px-3 text-sm font-medium text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              >
                <option value="todos">Todos</option>
                <option value="moto">Moto</option>
                <option value="bike">Bike</option>
                <option value="ambos">Ambos</option>
              </select>
            </label>

            <label className="text-xs font-semibold text-muted">
              Status
              <select
                aria-label="Filtrar por status"
                value={status}
                onChange={(e) => setStatus(e.target.value as AdminStatusFilter)}
                className="mt-1 h-10 w-full rounded-xl border border-[#ead7b8] bg-paper px-3 text-sm font-medium text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              >
                <option value="ativos">Ativos</option>
                <option value="optout">Opt-out</option>
                <option value="todos">Todos</option>
              </select>
            </label>

            <label className="text-xs font-semibold text-muted">
              Período
              <select
                aria-label="Filtrar por período"
                value={periodo}
                onChange={(e) =>
                  setPeriodo(e.target.value as AdminPeriodFilter)
                }
                className="mt-1 h-10 w-full rounded-xl border border-[#ead7b8] bg-paper px-3 text-sm font-medium text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              >
                <option value="todos">Todo o período</option>
                <option value="7d">Últimos 7 dias</option>
                <option value="30d">Últimos 30 dias</option>
                <option value="90d">Últimos 90 dias</option>
              </select>
            </label>

            <label className="text-xs font-semibold text-muted">
              Buscar
              <input
                type="search"
                aria-label="Buscar por nome ou telefone"
                placeholder="Nome ou telefone"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-[#ead7b8] bg-paper px-3 text-sm font-medium text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              />
            </label>
          </div>
        </div>

        {filteredLeads.length === 0 ? (
          <p className="mt-5 text-sm text-muted">
            {loadingLeads
              ? "Carregando leads…"
              : "Nenhum lead encontrado para os filtros aplicados."}
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#ead7b8] text-xs uppercase text-muted">
                  <th className="py-2 pr-3">Nome</th>
                  <th className="py-2 pr-3">WhatsApp</th>
                  <th className="py-2 pr-3">Interesse</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">UTM</th>
                  <th className="py-2 pr-3">Consentimento</th>
                  <th className="py-2 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ead7b8]/60">
                {filteredLeads.map((lead) => {
                  const active = isActiveVipLead(lead);
                  const utmSummary = [
                    lead.utm_source,
                    lead.utm_medium,
                    lead.utm_campaign,
                  ]
                    .filter(Boolean)
                    .join(" / ");
                  return (
                    <tr key={lead.id} className="align-middle">
                      <td className="py-3 pr-3 font-semibold text-ink">
                        {lead.nome}
                      </td>
                      <td className="py-3 pr-3 whitespace-nowrap">
                        {formatE164Display(lead.whatsapp_e164)}
                      </td>
                      <td className="py-3 pr-3 capitalize">{lead.interesse}</td>
                      <td className="py-3 pr-3">
                        {active ? (
                          <span className="inline-block rounded-full bg-pine/10 px-2.5 py-0.5 text-xs font-bold text-pine">
                            Ativo
                          </span>
                        ) : (
                          <span className="inline-block rounded-full bg-[#9a3412]/10 px-2.5 py-0.5 text-xs font-bold text-[#9a3412]">
                            {lead.opted_out_at ? "Opt-out" : "Sem consentimento"}
                          </span>
                        )}
                      </td>
                      <td className="py-3 pr-3 text-xs text-muted">
                        {utmSummary || "—"}
                      </td>
                      <td className="py-3 pr-3 text-xs text-muted whitespace-nowrap">
                        {formatDatePtBr(lead.consent_at)}
                      </td>
                      <td className="py-3 text-right">
                        {lead.opted_out_at === null ? (
                          <button
                            type="button"
                            onClick={() => setConfirmLead(lead)}
                            className="inline-flex min-h-9 items-center justify-center rounded-lg border border-[#9a3412] px-3 py-1 text-xs font-bold text-[#9a3412] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                          >
                            Marcar SAIR
                          </button>
                        ) : (
                          <span className="text-xs text-muted">
                            SAIR em {formatDatePtBr(lead.opted_out_at)}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Disparo Reserva (wa.me 1 a 1) */}
      <section
        aria-labelledby="wame-dispatch-heading"
        className="mt-6 rounded-2xl border border-[#ead7b8] bg-white p-5 shadow-sm"
      >
        <p className="font-display text-xs uppercase tracking-[0.16em] text-[#9a3412]">
          Canal Reserva · Manual 1 a 1
        </p>
        <h2
          id="wame-dispatch-heading"
          className="mt-1 font-display text-2xl uppercase text-ink"
        >
          Disparo individual via wa.me
        </h2>
        <p className="mt-1 text-sm text-muted">
          Abre cada conversa manualmente (sem disparo em massa automático).
          Leads com opt-out nunca aparecem nesta lista e toda mensagem inclui
          automaticamente &ldquo;{MANDATORY_OPT_OUT_PHRASE}&rdquo;.
        </p>

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs font-semibold text-muted">
                Template
                <select
                  aria-label="Template de mensagem"
                  value={selectedTemplateId}
                  onChange={(e) => handleTemplateChange(e.target.value)}
                  className="mt-1 h-10 w-full rounded-xl border border-[#ead7b8] bg-paper px-3 text-sm font-medium text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                >
                  {DEFAULT_DISPATCH_TEMPLATES.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-xs font-semibold text-muted">
                Slug da campanha (UTM)
                <input
                  type="text"
                  aria-label="Slug da campanha"
                  value={campaignSlug}
                  onChange={(e) => setCampaignSlug(e.target.value)}
                  placeholder="ofertas-moto"
                  className="mt-1 h-10 w-full rounded-xl border border-[#ead7b8] bg-paper px-3 text-sm font-medium text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                />
              </label>
            </div>

            <label className="block text-xs font-semibold text-muted">
              Texto da mensagem (use <code>{"{nome}"}</code> e{" "}
              <code>{"{link}"}</code>)
              <textarea
                aria-label="Texto da mensagem"
                rows={4}
                value={templateBody}
                onChange={(e) => setTemplateBody(e.target.value)}
                className="mt-1 w-full rounded-xl border border-[#ead7b8] bg-paper p-3 text-sm text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              />
            </label>
          </div>

          <div className="rounded-xl border border-[#ead7b8] bg-paper/60 p-4">
            <p className="text-xs font-bold uppercase text-muted">
              Prévia da mensagem final
            </p>
            <pre className="mt-2 whitespace-pre-wrap font-sans text-sm leading-snug text-ink">
              {messagePreview}
            </pre>
            <p className="mt-3 break-all text-xs text-muted">
              Link rastreado: <code>{trackedUrlPreview}</code>
            </p>
          </div>
        </div>

        <div className="mt-4">
          {broadcastEligible.length === 0 ? (
            <p className="text-sm text-muted">
              Nenhum lead ativo elegível para envio individual nos filtros
              atuais.
            </p>
          ) : (
            <ul className="divide-y divide-[#ead7b8]/70 rounded-xl border border-[#ead7b8]">
              {broadcastEligible.map((lead) => {
                const waUrl = buildLeadWhatsAppUrl(lead, templateBody, {
                  siteUrl,
                  campaignSlug,
                });
                if (!waUrl) return null;
                const opened = sentIds.has(lead.id);
                return (
                  <li
                    key={`dispatch-${lead.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  >
                    <div>
                      <p className="text-sm font-semibold text-ink">
                        {lead.nome}{" "}
                        <span className="text-xs font-normal text-muted">
                          ({lead.interesse})
                        </span>
                      </p>
                      <p className="text-xs text-muted">
                        {formatE164Display(lead.whatsapp_e164)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {opened ? (
                        <span className="text-xs font-semibold text-pine">
                          Aberto
                        </span>
                      ) : null}
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() =>
                          setSentIds((prev) => {
                            const next = new Set(prev);
                            next.add(lead.id);
                            return next;
                          })
                        }
                        className="inline-flex min-h-10 items-center justify-center rounded-xl bg-pine px-4 py-2 text-xs font-bold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                      >
                        Enviar 1 a 1
                      </a>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* Diálogo de confirmação de opt-out manual */}
      {confirmLead ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-optout-title"
        >
          <div className="w-full max-w-sm rounded-2xl border border-[#ead7b8] bg-white p-5 shadow-xl">
            <h3
              id="confirm-optout-title"
              className="font-display text-xl uppercase text-ink"
            >
              Confirmar SAIR
            </h3>
            <p className="mt-2 text-sm text-ink">
              Marcar opt-out manual para{" "}
              <strong>{confirmLead.nome}</strong> (
              {formatE164Display(confirmLead.whatsapp_e164)})? O contato será
              imediatamente excluído das exportações e dos links de envio.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={savingOptOut}
                onClick={() => setConfirmLead(null)}
                className="inline-flex min-h-10 items-center justify-center rounded-xl border border-[#ead7b8] bg-paper px-4 py-2 text-sm font-semibold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={savingOptOut}
                onClick={() => void handleConfirmOptOut()}
                className="inline-flex min-h-10 items-center justify-center rounded-xl bg-[#9a3412] px-4 py-2 text-sm font-bold text-white disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              >
                {savingOptOut ? "Salvando…" : "Confirmar SAIR"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}

export default AdminDashboard;
