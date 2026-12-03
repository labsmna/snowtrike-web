-- =====================================================================
-- Snowtrike · base de dades a Supabase (14: factures)
-- Executa-ho després de 01 a 13. Es pot tornar a executar.
-- Cada comanda cobrada rep un número de factura correlatiu i sense salts
-- (F2026-00001, F2026-00002...). Si una comanda facturada es cancel·la, rep una
-- factura rectificativa (R2026-00001...). La numeració la fa la base de dades,
-- mai el navegador. El client la veu des del seu compte o amb l'enllaç secret
-- del correu de confirmació.
-- =====================================================================

alter table public.orders add column if not exists invoice_number text unique;
alter table public.orders add column if not exists invoice_date timestamptz;
alter table public.orders add column if not exists credit_number text unique;
alter table public.orders add column if not exists credit_date timestamptz;
-- Clau secreta per veure la factura sense compte (va a l'enllaç del correu).
alter table public.orders add column if not exists invoice_token uuid not null default gen_random_uuid();

-- Comptadors per sèrie i any (F2026, R2026...). Només els fa servir la base de dades.
create table if not exists public.invoice_counters (
  series text primary key,
  last int not null default 0
);
alter table public.invoice_counters enable row level security;
revoke all on public.invoice_counters from public, anon, authenticated;

create or replace function public.next_invoice_number(p_prefix text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_series text := p_prefix || to_char(now() at time zone 'Europe/Madrid', 'YYYY');
  n int;
begin
  insert into invoice_counters as c (series, last) values (v_series, 1)
  on conflict (series) do update set last = c.last + 1
  returning last into n;
  return v_series || '-' || lpad(n::text, 5, '0');
end;
$$;
revoke all on function public.next_invoice_number(text) from public, anon, authenticated;

-- Quan una comanda queda cobrada, rep factura; si després es cancel·la, rectificativa.
create or replace function public.set_invoice()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status in ('pagada', 'enviada', 'lliurada') and new.invoice_number is null then
    new.invoice_number := public.next_invoice_number('F');
    new.invoice_date := now();
  end if;
  if tg_op = 'UPDATE' and new.status = 'cancel·lada' and new.invoice_number is not null and new.credit_number is null then
    new.credit_number := public.next_invoice_number('R');
    new.credit_date := now();
  end if;
  return new;
end;
$$;
revoke all on function public.set_invoice() from public, anon, authenticated;

drop trigger if exists orders_set_invoice on public.orders;
create trigger orders_set_invoice before insert or update of status on public.orders
  for each row execute function public.set_invoice();

-- Comandes ja cobrades d'abans: factura per ordre de data.
do $$
declare r record;
begin
  for r in select number, created_at from public.orders
            where status in ('pagada', 'enviada', 'lliurada') and invoice_number is null
            order by created_at loop
    update public.orders set invoice_number = public.next_invoice_number('F'), invoice_date = r.created_at where number = r.number;
  end loop;
end $$;

-- Dades de la factura: per al client (amb sessió o amb la clau del correu) i per a l'administrador.
create or replace function public.order_invoice(p_number text, p_token uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  o orders%rowtype;
  v_cfg jsonb := coalesce((select s.value from store s where s.key = 'config'), '{}'::jsonb);
begin
  select * into o from orders where number = p_number;
  if not found then return null; end if;
  if not ((p_token is not null and o.invoice_token = p_token)
          or (auth.uid() is not null and o.user_id = auth.uid())
          or public.is_admin()) then
    return null;
  end if;
  if o.invoice_number is null then
    return jsonb_build_object('number', o.number, 'pending', true, 'status', o.status);
  end if;
  return jsonb_build_object(
    'number', o.number, 'status', o.status, 'method', o.method,
    'invoice', o.invoice_number, 'invoiceDate', o.invoice_date,
    'credit', o.credit_number, 'creditDate', o.credit_date,
    'customer', o.customer - 'lang', 'lines', o.lines,
    'subtotal', o.subtotal, 'shipping', o.shipping, 'total', o.total, 'vat', o.vat,
    'shippingName', coalesce(o.delivery ->> 'carrier', o.delivery ->> 'method', ''),
    'seller', coalesce(v_cfg -> 'company', '{}'::jsonb),
    'vatRate', coalesce((v_cfg ->> 'vat')::numeric, 0.21)
  );
end;
$$;
revoke all on function public.order_invoice(text, uuid) from public;
grant execute on function public.order_invoice(text, uuid) to anon, authenticated;

-- Comprovació
select (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'orders'
          and column_name in ('invoice_number', 'invoice_date', 'credit_number', 'credit_date', 'invoice_token')) as columnes_factura,
       (select count(*) from public.orders where invoice_number is not null) as comandes_amb_factura;
