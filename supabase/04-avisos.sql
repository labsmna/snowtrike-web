-- =====================================================================
-- Snowtrike · base de dades a Supabase (4: avisos al mòbil)
-- Executa-ho després de 01, 02 i 03. Es pot tornar a executar.
-- =====================================================================

-- Mòbils i ordinadors on l'administrador ha activat els avisos.
create table if not exists public.push_subscriptions (
  endpoint text primary key,
  keys jsonb not null,
  email text,
  device text,
  created_at timestamptz not null default now()
);

-- Claus internes del servidor (la clau per signar els avisos es crea sola).
create table if not exists public.app_keys (
  name text primary key,
  value jsonb not null,
  created_at timestamptz not null default now()
);

-- Ningú des del navegador: només la funció "botiga" (clau de servei).
alter table public.push_subscriptions enable row level security;
alter table public.app_keys enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
revoke all on public.app_keys from anon, authenticated;
grant all on public.push_subscriptions to service_role;
grant all on public.app_keys to service_role;

-- Per avisar un sol cop de cada comanda i de cada pressupost.
alter table public.orders add column if not exists notified_at timestamptz;
alter table public.quotes add column if not exists notified_at timestamptz;
