-- =====================================================================
-- Màrqueting: contactes que han acceptat rebre correus i campanyes enviades
-- Només s'envia a qui ho ha acceptat (casella al pagament o subscripció confirmada
-- al peu de la web) i tothom pot donar-se de baixa amb un clic. Es pot tornar a executar.
-- Les dues taules només les toca la funció «botiga» (amb la clau de servei).
-- =====================================================================

create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  name text not null default '',
  country text not null default '',
  zip text not null default '',
  lang text not null default 'ca',
  consent boolean not null default false,        -- ha acceptat rebre novetats i ofertes
  consent_at timestamptz,
  consent_source text not null default '',       -- checkout · newsletter · admin
  confirm_sent_at timestamptz,                   -- darrer correu de confirmació enviat
  unsubscribed_at timestamptz,
  token uuid not null default gen_random_uuid(), -- per a l'enllaç de baixa i de confirmació
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists contacts_email_key on public.contacts (lower(email));
create unique index if not exists contacts_token_key on public.contacts (token);

create table if not exists public.campaigns (
  id uuid primary key default gen_random_uuid(),
  subject text not null,
  body text not null default '',
  cta_label text not null default '',
  cta_url text not null default '',
  filters jsonb not null default '{}'::jsonb,
  kind text not null default 'campaign',         -- campaign · test
  recipients int not null default 0,
  sent int not null default 0,
  failed int not null default 0,
  error text,
  created_by text,
  created_at timestamptz not null default now()
);

alter table public.contacts enable row level security;
alter table public.campaigns enable row level security;
revoke all on public.contacts from anon, authenticated;
revoke all on public.campaigns from anon, authenticated;

select
  (select count(*) from information_schema.tables where table_schema = 'public' and table_name in ('contacts', 'campaigns')) as taules_creades;
