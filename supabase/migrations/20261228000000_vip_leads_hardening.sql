-- Migration: hardening consolidado e idempotente de public.vip_leads (Fase 1).
-- 1. Garante que EXECUTE em public.vip_lead_signup esteja revogado de PUBLIC, anon e
--    authenticated (mantendo apenas service_role) caso a assinatura de 6 argumentos exista.
-- 2. Garante a coluna opted_out_at timestamptz null e cria índice parcial para leads ativos.
-- 3. Reafirma RLS ativa/forçada, privilégios mínimos e as 3 policies de admin via public.is_vip_admin()
--    (verificação direta em auth.users para alandiogor@gmail.com confirmado e não anônimo).

do $$
begin
  if to_regprocedure('public.vip_lead_signup(text,text,text,text,text,text)') is not null then
    revoke all on function public.vip_lead_signup(text, text, text, text, text, text)
      from public, anon, authenticated;
    grant execute on function public.vip_lead_signup(text, text, text, text, text, text)
      to service_role;
  end if;
end
$$;

alter table public.vip_leads
  add column if not exists opted_out_at timestamptz null;

-- Índice parcial para acelerar listagens e exportações de leads ativos (LGPD).
create index if not exists vip_leads_active_created_at_idx
  on public.vip_leads (created_at desc)
  where opted_out_at is null;

alter table public.vip_leads enable row level security;
alter table public.vip_leads force row level security;

revoke all on table public.vip_leads from public, anon, authenticated;
grant select, update, delete on table public.vip_leads to authenticated;

drop policy if exists vip_leads_admin_select on public.vip_leads;
create policy vip_leads_admin_select
  on public.vip_leads
  for select
  to authenticated
  using ((select public.is_vip_admin()));

comment on policy vip_leads_admin_select on public.vip_leads is
  'Restringe SELECT na tabela vip_leads exclusivamente ao administrador confirmado em auth.users via public.is_vip_admin().';

drop policy if exists vip_leads_admin_update on public.vip_leads;
create policy vip_leads_admin_update
  on public.vip_leads
  for update
  to authenticated
  using ((select public.is_vip_admin()))
  with check ((select public.is_vip_admin()));

comment on policy vip_leads_admin_update on public.vip_leads is
  'Restringe UPDATE na tabela vip_leads exclusivamente ao administrador confirmado em auth.users via public.is_vip_admin().';

drop policy if exists vip_leads_admin_delete on public.vip_leads;
create policy vip_leads_admin_delete
  on public.vip_leads
  for delete
  to authenticated
  using ((select public.is_vip_admin()));

comment on policy vip_leads_admin_delete on public.vip_leads is
  'Restringe DELETE na tabela vip_leads exclusivamente ao administrador confirmado em auth.users via public.is_vip_admin().';
