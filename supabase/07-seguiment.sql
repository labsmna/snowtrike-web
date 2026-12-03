-- =====================================================================
-- Snowtrike · base de dades a Supabase (7: seguiment dels paquets)
-- Executa-ho després de 01 a 06. Es pot tornar a executar.
-- Afegeix les dates d'enviament i lliurament, i la consulta pública de
-- "On és la meva comanda?" (només amb número de comanda + correu).
-- =====================================================================

alter table public.orders add column if not exists shipped_at timestamptz;
alter table public.orders add column if not exists delivered_at timestamptz;

-- Les dates es posen soles quan la comanda canvia d'estat (des del panell o des de Sendcloud).
create or replace function public.stamp_order_dates()
returns trigger
language plpgsql
as $$
begin
  if new.status = 'enviada' and new.shipped_at is null then new.shipped_at := now(); end if;
  if new.status = 'lliurada' then
    if new.shipped_at is null then new.shipped_at := now(); end if;
    if new.delivered_at is null then new.delivered_at := now(); end if;
  end if;
  return new;
end;
$$;

drop trigger if exists orders_stamp_dates on public.orders;
create trigger orders_stamp_dates before update on public.orders
  for each row execute function public.stamp_order_dates();

-- Les comandes que ja són enviades o lliurades abans d'aquest canvi: data aproximada.
update public.orders set shipped_at = created_at where status in ('enviada', 'lliurada') and shipped_at is null;
update public.orders set delivered_at = shipped_at where status = 'lliurada' and delivered_at is null;

-- Consulta pública: només si el número de comanda i el correu coincideixen.
-- No torna adreça, telèfon ni productes; només l'estat i el seguiment.
create or replace function public.track_order(p_number text, p_email text)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  o orders%rowtype;
  v_url text;
begin
  select * into o from orders
  where upper(number) = upper(btrim(coalesce(p_number, '')))
    and lower(customer ->> 'email') = lower(btrim(coalesce(p_email, '')))
  limit 1;
  if not found then return null; end if;

  v_url := coalesce(o.label ->> 'trackingUrl', '');
  if v_url !~ '^https://' then v_url := ''; end if;

  return jsonb_build_object(
    'number', o.number,
    'status', o.status,
    'createdAt', o.created_at,
    'shippedAt', o.shipped_at,
    'deliveredAt', o.delivered_at,
    'method', coalesce(o.delivery ->> 'method', 'home'),
    'zone', coalesce(o.delivery ->> 'zone', 'peninsula'),
    'carrier', case when coalesce(o.label ->> 'provider', '') = 'prova' then '' else coalesce(o.label ->> 'carrier', '') end,
    'tracking', case when coalesce(o.label ->> 'provider', '') = 'prova' then '' else coalesce(o.label ->> 'tracking', '') end,
    'trackingUrl', case when coalesce(o.label ->> 'provider', '') = 'prova' then '' else v_url end,
    'carrierStatus', coalesce(o.carrier_status, '')
  );
end;
$$;

revoke all on function public.track_order(text, text) from public;
grant execute on function public.track_order(text, text) to anon, authenticated;
