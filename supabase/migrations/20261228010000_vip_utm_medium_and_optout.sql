-- Migration: adiciona utm_medium em public.vip_leads, atualiza public.vip_lead_signup
-- para persistir utm_medium e cria RPC server-only public.vip_lead_opt_out (Fase 2 - LGPD).
-- Idempotente: pode ser executada múltiplas vezes sem erro.

alter table public.vip_leads
  add column if not exists utm_medium text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'vip_leads_utm_medium_length_check'
      and conrelid = 'public.vip_leads'::regclass
  ) then
    alter table public.vip_leads
      add constraint vip_leads_utm_medium_length_check
      check (utm_medium is null or char_length(utm_medium) <= 120);
  end if;
end
$$;

grant select, update on table public.vip_leads to service_role;

-- Nova assinatura de public.vip_lead_signup incluindo p_utm_medium ao final
-- (mantém os 6 primeiros parâmetros na mesma ordem para compatibilidade).
create or replace function public.vip_lead_signup(
  p_nome text,
  p_whatsapp_e164 text,
  p_interesse text,
  p_consent_text_version text,
  p_utm_source text default null,
  p_utm_campaign text default null,
  p_utm_medium text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_nome is null
     or char_length(btrim(p_nome)) not between 1 and 80
     or char_length(p_nome) > 80
  then
    raise exception 'Dados de cadastro inválidos.' using errcode = '22023';
  end if;

  if p_whatsapp_e164 is null
     or p_whatsapp_e164 !~ '^\+55[1-9][0-9]{9,10}$'
  then
    raise exception 'Dados de cadastro inválidos.' using errcode = '22023';
  end if;

  if p_interesse is null
     or p_interesse not in ('moto', 'bike', 'ambos')
  then
    raise exception 'Dados de cadastro inválidos.' using errcode = '22023';
  end if;

  if p_consent_text_version is null
     or char_length(btrim(p_consent_text_version)) not between 1 and 64
     or char_length(p_consent_text_version) > 64
  then
    raise exception 'Dados de cadastro inválidos.' using errcode = '22023';
  end if;

  if p_utm_source is not null and char_length(p_utm_source) > 120 then
    raise exception 'Dados de cadastro inválidos.' using errcode = '22023';
  end if;

  if p_utm_campaign is not null and char_length(p_utm_campaign) > 120 then
    raise exception 'Dados de cadastro inválidos.' using errcode = '22023';
  end if;

  if p_utm_medium is not null and char_length(p_utm_medium) > 120 then
    raise exception 'Dados de cadastro inválidos.' using errcode = '22023';
  end if;

  insert into public.vip_leads (
    nome,
    whatsapp_e164,
    interesse,
    consent_at,
    consent_text_version,
    utm_source,
    utm_campaign,
    utm_medium
  ) values (
    p_nome,
    p_whatsapp_e164,
    p_interesse,
    now(),
    p_consent_text_version,
    p_utm_source,
    p_utm_campaign,
    p_utm_medium
  )
  on conflict do nothing;
end;
$$;

-- Atualiza as duas policies do definer para apontar para a nova assinatura de 7 parâmetros
-- antes de remover a assinatura antiga de 6 parâmetros (evita dependência e ambiguidade).
drop policy if exists vip_leads_definer_insert on public.vip_leads;
create policy vip_leads_definer_insert
  on public.vip_leads
  for insert
  with check (
    current_user not in ('anon', 'authenticated')
    and current_user in (
      (
        select pg_catalog.pg_get_userbyid(c.relowner)
        from pg_catalog.pg_class c
        where c.oid = 'public.vip_leads'::pg_catalog.regclass
      ),
      (
        select pg_catalog.pg_get_userbyid(p.proowner)
        from pg_catalog.pg_proc p
        where p.oid = 'public.vip_lead_signup(text,text,text,text,text,text,text)'::pg_catalog.regprocedure
      )
    )
    and opted_out_at is null
  );

comment on policy vip_leads_definer_insert on public.vip_leads is
  'Permite INSERT sob FORCE RLS exclusivamente ao role definer/dono da tabela e da RPC vip_lead_signup (nunca para anon ou authenticated).';

drop policy if exists vip_leads_definer_select on public.vip_leads;
create policy vip_leads_definer_select
  on public.vip_leads
  for select
  using (
    current_user not in ('anon', 'authenticated')
    and current_user in (
      (
        select pg_catalog.pg_get_userbyid(c.relowner)
        from pg_catalog.pg_class c
        where c.oid = 'public.vip_leads'::pg_catalog.regclass
      ),
      (
        select pg_catalog.pg_get_userbyid(p.proowner)
        from pg_catalog.pg_proc p
        where p.oid = 'public.vip_lead_signup(text,text,text,text,text,text,text)'::pg_catalog.regprocedure
      )
    )
  );

comment on policy vip_leads_definer_select on public.vip_leads is
  'Permite SELECT sob FORCE RLS exclusivamente ao role definer/dono da tabela e da RPC vip_lead_signup, para o ON CONFLICT DO NOTHING (nunca para anon ou authenticated).';

drop function if exists public.vip_lead_signup(text, text, text, text, text, text);

revoke all on function public.vip_lead_signup(text, text, text, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.vip_lead_signup(text, text, text, text, text, text, text)
  to service_role;

comment on function public.vip_lead_signup(text, text, text, text, text, text, text) is
  'Cadastra lead VIP (com utm_source, utm_campaign e utm_medium), força consent_at = now() e ignora duplicados sem vazar existência prévia nem expor id.';

-- RPC server-only para opt-out self-service (/api/sair).
-- SECURITY INVOKER: apenas service_role (BYPASSRLS) tem EXECUTE, mantendo o conjunto
-- mínimo de policies de RLS na tabela e preservando o timestamp do primeiro opt-out.
create or replace function public.vip_lead_opt_out(
  p_whatsapp_e164 text
)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if p_whatsapp_e164 is null
     or p_whatsapp_e164 !~ '^\+55[1-9][0-9]{9,10}$'
  then
    raise exception 'Dados de descadastro inválidos.' using errcode = '22023';
  end if;

  update public.vip_leads
     set opted_out_at = coalesce(opted_out_at, now())
   where whatsapp_e164 = p_whatsapp_e164;
end;
$$;

revoke all on function public.vip_lead_opt_out(text)
  from public, anon, authenticated;
grant execute on function public.vip_lead_opt_out(text)
  to service_role;

comment on function public.vip_lead_opt_out(text) is
  'Registra opted_out_at de forma idempotente e neutra (sempre void) para uso exclusivo da rota server-side /api/sair com service_role.';
