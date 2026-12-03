-- =====================================================================
-- Snowtrike · base de dades a Supabase (12: comptes de client)
-- Executa-ho després de 01 a 11. Es pot tornar a executar.
-- Els clients es poden crear un compte (Supabase Auth) i guardar-hi les seves
-- dades d'enviament per a properes compres. No es guarda mai cap targeta.
-- =====================================================================

-- ---------- Dades del client ----------
create table if not exists public.customers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  name text not null default '' check (char_length(name) <= 200),
  phone text not null default '' check (char_length(phone) <= 60),
  nif text not null default '' check (char_length(nif) <= 30),
  address text not null default '' check (char_length(address) <= 300),
  zip text not null default '' check (char_length(zip) <= 20),
  city text not null default '' check (char_length(city) <= 120),
  country text not null default 'Espanya' check (char_length(country) <= 60),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.customers enable row level security;

drop policy if exists "clients: veuen les seves dades" on public.customers;
create policy "clients: veuen les seves dades" on public.customers for select to authenticated using (user_id = auth.uid());
drop policy if exists "clients: creen les seves dades" on public.customers;
create policy "clients: creen les seves dades" on public.customers for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "clients: canvien les seves dades" on public.customers;
create policy "clients: canvien les seves dades" on public.customers for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

revoke all on public.customers from anon;
grant select, insert, update on public.customers to authenticated;

-- ---------- Comandes lligades al compte ----------
alter table public.orders add column if not exists user_id uuid references auth.users (id) on delete set null;
-- Clau secreta de cada comanda: només la veu qui la fa. Serveix per lligar al compte
-- una comanda feta sense sessió (mai per número + correu, que són fàcils d'endevinar).
alter table public.orders add column if not exists claim_token uuid not null default gen_random_uuid();
create index if not exists orders_user_id_idx on public.orders (user_id, created_at desc);

-- El client veu només les seves comandes (l'administrador ja les veu totes).
drop policy if exists "comandes: el client veu les seves" on public.orders;
create policy "comandes: el client veu les seves" on public.orders for select to authenticated using (user_id = auth.uid());

-- Si qui fa la comanda té sessió iniciada, la comanda queda al seu compte.
create or replace function public.set_order_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.user_id := auth.uid();
  return new;
end;
$$;
revoke all on function public.set_order_user() from public, anon, authenticated;

drop trigger if exists orders_set_user on public.orders;
create trigger orders_set_user before insert on public.orders
  for each row execute function public.set_order_user();

-- Lliga al compte una comanda feta abans de crear-lo (amb la clau secreta de la comanda).
create or replace function public.claim_order(p_number text, p_token uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  n int;
begin
  if auth.uid() is null then return false; end if;
  update orders set user_id = auth.uid()
   where number = p_number and claim_token = p_token and user_id is null
     and created_at > now() - interval '7 days';
  get diagnostics n = row_count;
  return n > 0;
end;
$$;
revoke all on function public.claim_order(text, uuid) from public, anon;
grant execute on function public.claim_order(text, uuid) to authenticated;

-- Dret d'esborrament: el client esborra el seu compte i les seves dades.
-- Les comandes es conserven (obligació comptable) però deixen d'estar lligades a ell.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Cal haver iniciat sessió.'; end if;
  if public.is_admin() then
    raise exception 'Aquest compte és d''administrador.';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- Comprovació
select (select count(*) from information_schema.tables where table_schema = 'public' and table_name = 'customers') as taula_clients,
       (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'orders' and column_name in ('user_id', 'claim_token')) as columnes_comandes;
