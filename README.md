# Bike Center Fartura — Links

Página estilo Linktree em **Next.js 15** (App Router), **Tailwind CSS** e componentes leves, focada em conversão para **WhatsApp**, tráfego para a loja no **Mercado Livre**, **localização no Google Maps**, **avaliações no Google**, captação **VIP com LGPD** (`/`, `/sair`) e painel **CRM `/admin`**.

## Stack

- Next.js 15, React 18, TypeScript
- Tailwind CSS
- **react-icons** (Google Maps, redes sociais, link externo, avaliação, endereço, horário e Pix) e SVGs inline em `src/components/BrandSymbols.tsx` (`WhatsAppSymbol` e `MercadoLivreIcon`)
- Vitest + Testing Library + PostgreSQL local (testes reais de RLS/RPC)
- Deploy sugerido: **Netlify** (`netlify.toml` + `@netlify/plugin-nextjs`)

## Ícones

Os ícones de interface e redes sociais vêm de **react-icons** (`FaExternalLinkAlt`, `FaStar`, `FaQrcode`, `FaMapMarkerAlt`, `FaClock`, `FaChevronLeft`, `FaChevronRight`, `SiGooglemaps`, `SiInstagram`, `SiTiktok`, `SiFacebook`), enquanto as marcas do WhatsApp e do Mercado Livre usam SVGs inline definidos em **`src/components/BrandSymbols.tsx`** (`WhatsAppSymbol`, com `<symbol id="icon-whatsapp">` reutilizado via `<use href="#icon-whatsapp" />`, e `MercadoLivreIcon`).

A logo usa **`public/logo.png`** (fundo transparente) com **`next/image`**, dentro de um **badge circular** branco com anel **`#9a3412`**.

O botão da loja no Mercado Livre e o mock do carrossel usam o componente **`MercadoLivreIcon`** (`src/components/BrandSymbols.tsx`), que renderiza o logotipo oficial do Mercado Livre em SVG inline (`viewBox="0 0 163 113"`, cores `#2d3277`, `#ffd100` e `#fff`).

**Favicon:** `src/app/icon.svg` (marca “BC”) + redirecionamento de `/favicon.ico` → `/icon.svg` no `next.config.mjs` para navegadores que ainda pedem o `.ico`.

**Link da loja no ML:** URL padrão completa (inclui o trecho `#origin=...` que o site do ML usa no roteamento). Se algo mudar, defina **`NEXT_PUBLIC_MERCADO_LIVRE_URL`** com o link copiado do painel do vendedor.

## Variáveis de ambiente

Copie `.env.example` para `.env.local` e ajuste:

| Variável | Uso |
|----------|-----|
| `NEXT_PUBLIC_SITE_URL` | URL canônica (Open Graph, sitemap, compartilhamento) |
| `NEXT_PUBLIC_MERCADO_LIVRE_URL` | Link completo da loja no Mercado Livre (opcional; se vazio, usa o padrão em `links.ts`) |
| `NEXT_PUBLIC_HIGHLIGHT_LABEL` | Texto do slot de oferta no topo (opcional; vazio = oculto) |
| `NEXT_PUBLIC_HIGHLIGHT_HREF` | URL do slot de oferta (obrigatório junto com o label para exibir) |
| `NEXT_PUBLIC_GTM_ID` | Google Tag Manager (opcional) |
| `NEXT_PUBLIC_FB_PIXEL_ID` | Meta Pixel (opcional) |
| `VIP_ENABLED` | Flag do formulário VIP (padrão **desligada**; só liga com `"true"` e exige novo deploy) |
| `TURNSTILE_SITE_KEY` | Site key pública do Cloudflare Turnstile (repassada ao client no build independente de `VIP_ENABLED`, para manter `/sair` ativo mesmo com a captação VIP desligada) |
| `TURNSTILE_SECRET` | Secret key do Cloudflare Turnstile (somente servidor, na função `/api/vip`) |
| `SUPABASE_URL` | URL do projeto Supabase (somente servidor, na função `/api/vip`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Chave `service_role` do Supabase — **somente servidor** (Netlify Function `/api/vip`); **nunca** `NEXT_PUBLIC_`, nunca no client. Necessária porque a RPC `vip_lead_signup` só é executável pela `service_role` (PR #16) |
| `VIP_RATE_SALT` | Salt para hash SHA-256 do IP no rate limit da função `/api/vip` (somente servidor) |
| `VIP_ALLOWED_HOSTS` | Lista opcional separada por vírgula de hostnames exatos permitidos no `Origin` e no `siteverify` do Turnstile (quando definida, substitui o padrão `contatobikecenter.netlify.app` + hosts de `URL` e `DEPLOY_PRIME_URL`). No domínio próprio, o DevOps configura o domínio aqui |
| `NEXT_PUBLIC_SUPABASE_URL` | URL pública do projeto Supabase (usada **exclusivamente** no painel `/admin`, com RLS) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Chave pública `anon` do Supabase (usada **exclusivamente** no painel `/admin`, com RLS; nunca `service_role`) |

No Netlify: **Site settings → Environment variables**.

## Formulário VIP, `/sair` e CRM `/admin`

O bloco de captação **Quero ofertas VIP no WhatsApp** fica logo abaixo do botão **Avalie no Google** na home padrão (`data-placa="hide"`, não aparece em `?utm_source=placa`) e carrega o formulário sob demanda apenas no clique (`next/dynamic` com `ssr: false`), injetando o script do Cloudflare Turnstile somente no primeiro foco ou visibilidade do formulário.

- **Flag padrão desligada (`VIP_ENABLED`)**: por padrão a flag vem desligada. Ela só ativa com o valor exato `VIP_ENABLED=true` (e `TURNSTILE_SITE_KEY` preenchida). Com a flag desligada, nada do bloco VIP entra no HTML da home e a função `/api/vip` responde `503` imediatamente sem ler o corpo.
- **Ligar ou desligar exige redeploy**: como `next.config.mjs` injeta `NEXT_PUBLIC_VIP_ENABLED` e `NEXT_PUBLIC_TURNSTILE_SITE_KEY` em tempo de build para eliminar o código morto quando desligado, alterar `VIP_ENABLED` ou `TURNSTILE_SITE_KEY` exige um **novo deploy** no Netlify.
- **Opt-out LGPD self-service (`/sair`)**: página `noindex, nofollow` ligada à Netlify Function `/api/sair` (com Turnstile `action=vip_optout`, honeypot e rate limit 5/10 min). Devolve **sempre resposta neutra**, não vaza existência do número e não é bloqueada quando `VIP_ENABLED=false`.
- **CRM `/admin` e `/admin/login`**: páginas `noindex, nofollow` protegidas por Supabase Auth (somente `alandiogor@gmail.com`) e RLS real no PostgreSQL. Oferece filtros, baixa manual `SAIR` com confirmação, exportação em **lotes automáticos ≤ 256** (CSV UTF-8 BOM com proteção contra CSV Injection + `.vcf` vCard) exclusivamente de leads ativos (`consent_at is not null` e `opted_out_at is null`), aviso de que a transmissão nativa exige o contato salvo na agenda, e disparo reserva manual **1 a 1 via `wa.me`** com UTM (`utm_source=whatsapp&utm_medium=vip&utm_campaign=<slug>`) e frase obrigatória `"Responda SAIR para não receber mais"`.

## Banco VIP (Supabase)

A estrutura do banco para captação de leads VIP com consentimento LGPD fica versionada em `supabase/`:

- `supabase/config.toml` — configuração mínima com `enable_signup = false` e `enable_anonymous_sign_ins = false` em `[auth]`, além de `enable_signup = false` em `[auth.email]`.
- `supabase/migrations/20261115000000_vip_leads.sql` — cria `public.vip_leads`, trigger `BEFORE INSERT` para forçar `consent_at = now()`, `public.is_vip_admin()` (verifica `auth.users` com `email = 'alandiogor@gmail.com'`, `email_confirmed_at is not null` e `not is_anonymous`), RLS `enable + force` e RPC `public.vip_lead_signup`.
- `supabase/migrations/20261124000000_revoke_execute_vip_lead_signup.sql` — revoga `EXECUTE` de `public.vip_lead_signup` para `PUBLIC`, `anon` e `authenticated`, mantendo apenas `service_role`.
- `supabase/migrations/20261228000000_vip_leads_hardening.sql` — consolida de forma idempotente o hardening (revogação guardada, `opted_out_at timestamptz null`, índice parcial `vip_leads_active_created_at_idx` em `where opted_out_at is null` e policies de admin via `is_vip_admin()`).
- `supabase/migrations/20261228010000_vip_utm_medium_and_optout.sql` — adiciona coluna `utm_medium` (`<= 120`), atualiza `public.vip_lead_signup` para 7 argumentos e cria a RPC server-only `public.vip_lead_opt_out(text)` (`EXECUTE` apenas para `service_role`, idempotente e neutra).

## Cabeçalhos de segurança e CSP

Definidos exclusivamente em `next.config.mjs` (sem duplicar no `netlify.toml`), aplicados a `/:path*`:

- `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy` restrita (liberando `clipboard-write=(self)` e `web-share=(self)` para o modal Pix)
- `Content-Security-Policy` (**enforce**): `default-src 'self'`, `connect-src` com Supabase e Cloudflare Turnstile, `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'` e sem `'unsafe-eval'`.
- `poweredByHeader: false`.

## Checklist de aprovação e go-live (Alan — Supabase + Netlify)

Nenhuma migration foi aplicada em produção (`ojdhepmhyebupavfgrkg`, `sa-east-1`) e nenhuma variável foi alterada no Netlify. Siga esta ordem antes de ligar a flag VIP:

1. **Aprovar e mergear os 4 PRs Draft em ordem:** Fase 1 → Fase 2 → Fase 3 → Fase 4.
2. **Conferir Auth no Supabase (`ojdhepmhyebupavfgrkg`, `sa-east-1`):**
   - `enable_signup = false` e `enable_anonymous_sign_ins = false`.
   - Único usuário administrador confirmado em `auth.users`: `alandiogor@gmail.com` (`email_confirmed_at` preenchido, `is_anonymous = false`).
3. **Aplicar migrations em produção (somente após OK explícito):**
   ```bash
   supabase db push --db-url "postgresql://postgres:<SENHA_DB>@db.ojdhepmhyebupavfgrkg.supabase.co:5432/postgres"
   ```
   Confirmar que `vip_leads_active_created_at_idx`, coluna `utm_medium`, `vip_lead_signup` (7 args) e `vip_lead_opt_out` (1 arg) existem e que apenas `service_role` possui `EXECUTE` nas duas RPCs.
4. **Configurar Cloudflare Turnstile:** criar widget para o domínio de produção e obter `TURNSTILE_SITE_KEY` e `TURNSTILE_SECRET` (nunca usar chaves de teste em produção).
5. **Configurar variáveis no Netlify (`Site settings → Environment variables`):**
   - **Somente servidor (nunca `NEXT_PUBLIC_`):** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `TURNSTILE_SECRET`, `VIP_RATE_SALT` (string aleatória longa), `VIP_ALLOWED_HOSTS` (se usar domínio próprio).
   - **Públicas (build/browser):** `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (somente `/admin`), `TURNSTILE_SITE_KEY` (repassada sempre no build para manter `/sair` ativo mesmo com `VIP_ENABLED=false`).
6. **Ligar a feature flag e fazer redeploy:** definir `VIP_ENABLED=true` e disparar um **novo deploy** no Netlify.
7. **Smoke test pós-deploy:**
   - Abrir `/` e `/?utm_source=placa` (verificar ausência de erros no console/violações de CSP e botão VIP oculto na placa).
   - Fazer 1 cadastro VIP real, baixar `.vcf` e conferir UTMs (`utm_source`, `utm_medium`, `utm_campaign`) no `/admin`.
   - Testar `/sair` (confirmar resposta neutra e que o contato some da exportação e do disparo `wa.me`).
   - Testar login em `/admin` com `alandiogor@gmail.com`, export CSV/vCard (lote ≤ 256) e conferir que outro e-mail é bloqueado pela UI e pela RLS.
   - Checar cabeçalhos HTTP (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, ausência de `X-Powered-By`).

### Teste local e no CI de RLS (PostgreSQL)

O teste `src/lib/vip-leads.pg.test.ts` localiza automaticamente qualquer versão disponível em `/usr/lib/postgresql/*/bin` (ou `PG_BIN`), sobe um cluster temporário com `initdb`, aplica `tests/sql/supabase-stub.sql` e todas as migrations em `supabase/migrations` (em ordem, 2x para idempotência), e valida RLS, privilégios e constraints localmente e no GitHub Actions (`.github/workflows/ci.yml`). O `describe.skipIf` é mantido apenas como fallback caso nenhum binário local do PostgreSQL exista.

## Scripts

```bash
npm install
npm run dev
npm run build
npm run start
npm run lint
npm run test
```

## CI

O workflow em `.github/workflows/ci.yml` executa lint, testes e build em cada push/PR para `main` ou `master`.

## Variante da placa (NFC)

Quem abre a página com `utm_source=placa` (também vale chave suja como `UTM_Source`, `utm _source` ou `utm%20_source`) vê um botão grande **Avaliar no Google** no topo dos links e não vê o carrossel “Como nos avaliar”. O endereço é o mesmo `googleReviewLink.href` de todo mundo: sem pré-filtro de estrelas, sem pergunta antes do link e sem texto de brinde, oferta, VIP ou prêmio. A animação de pulso e o `prefers-reduced-motion` continuam iguais.

Sem esse parâmetro, a página permanece a de hoje. A troca é feita no HTML estático: um script no início do body marca `<html data-utm-source="placa">` antes da pintura e o CSS mostra só um dos dois blocos, para não deslocar o layout nem divergir na hidratação. Esse script (`src/lib/placa-bootstrap.ts`) é a única leitura de UTM no caminho crítico: é texto fixo, lê a query em runtime com `URLSearchParams` e só escreve no DOM valores de uma allowlist (`placa`); nada da query é interpolado no HTML.

## Estrutura principal

- `src/app/page.tsx` — landing pública
- `src/app/sair/page.tsx` — opt-out LGPD self-service (`noindex, nofollow`)
- `src/app/admin/page.tsx` e `src/app/admin/login/page.tsx` — CRM VIP (`noindex, nofollow`)
- `netlify/functions/vip.ts` e `netlify/functions/sair.ts` — endpoints server-side com `service_role`
- `src/app/layout.tsx` — metadata, SEO, JSON-LD
- `src/components/LinksSection.tsx` — botões e animações (inclui **Avalie no Google** e o CTA da placa)
- `src/components/BrandSymbols.tsx` — SVGs inline de marca (`WhatsAppSymbol` e `MercadoLivreIcon`)
- `src/components/ReviewCarousel.tsx` — carrossel estático do passo a passo (site → Maps → escrever → publicar)
- `src/lib/query.ts` — normalização das chaves de UTM (`trim`, minúsculas, sem espaços ou `%20`)
- `src/lib/vip-leads.ts` — contrato de leads ativos (LGPD)
- `src/lib/admin-auth.ts` e `src/lib/admin-crm.ts` — Auth/RLS e lógica de CRM (lotes ≤ 256, CSV injection, vCard, `wa.me`)
- `src/components/Analytics.tsx` — GTM e Meta Pixel (quando configurados)
- `src/lib/links.ts` — URLs (WhatsApp Claro/Vivo, Mercado Livre, [Google Maps](https://www.google.com/maps/dir/?api=1&destination=-23.3883268%2C-49.5062797) com destino nas coordenadas do pin oficial, [avaliações no Google](https://www.google.com/maps/place/Bike+Center+Fartura/@-23.3883268,-49.5062797,17z/data=!4m8!3m7!1s0x94c1a51538905ff9:0x7771bcda03c58d75!8m2!3d-23.3883268!4d-49.5062797!9m1!1b1!16s%2Fg%2F11c5bhrp_y), redes), NAP da loja física (Rua Mário Stella, 355 · Fartura/SP · Seg–Sex 8h–18h · Sáb 8h–13h), slot opcional de oferta e mensagem padrão do WhatsApp (consultora Rita)
- `public/logo.png` — logo da loja (PNG com transparência)

## Licença

Projeto privado da Bike Center Fartura.
