-- =====================================================================
-- Snowtrike · base de dades a Supabase (8: transportistes amb preu real)
-- Executa-ho després de 01 a 07. Es pot tornar a executar.
-- El servidor (funció "botiga", ruta shipping-quotes) demana els preus a Packlink
-- i els guarda aquí amb una caducitat curta. place_order només accepta aquests
-- preus guardats: el navegador mai no decideix quant paga d'enviament.
-- =====================================================================

create table if not exists public.shipping_quotes (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 minutes',
  service_id text not null,
  carrier text not null,
  name text not null,
  price numeric(10, 2) not null check (price >= 0),
  transit_hours int,
  country text not null,
  zip text not null,
  kg numeric(10, 3) not null,
  packages jsonb
);
create index if not exists shipping_quotes_created_at_idx on public.shipping_quotes (created_at desc);
alter table public.shipping_quotes enable row level security;
revoke all on public.shipping_quotes from anon, authenticated;
grant all on public.shipping_quotes to service_role;

-- ---------- Crear una comanda (amb l'opció "carrier") ----------
create or replace function public.place_order(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg jsonb := coalesce((select s.value from store s where s.key = 'config'), '{}'::jsonb);
  v_ship jsonb := coalesce(v_cfg -> 'shipping', '{}'::jsonb);
  v_vat numeric := coalesce((v_cfg ->> 'vat')::numeric, 0.21);
  v_in jsonb := coalesce(payload -> 'customer', '{}'::jsonb);
  v_customer jsonb;
  v_item jsonb;
  v_p record;
  v_qty int;
  v_price numeric;
  v_off numeric;
  v_unit numeric;
  v_line numeric;
  v_lines jsonb := '[]'::jsonb;
  v_subtotal numeric := 0;
  v_kg numeric := 0;
  v_fixed numeric := 0;
  v_oversize boolean := false;
  v_country text;
  v_zip text;
  v_zone_id text;
  v_zone jsonb;
  v_brackets numeric[] := array[2, 5, 10, 20, 30];
  v_idx int;
  v_base numeric;
  v_method text := coalesce(nullif(payload ->> 'shipping', ''), 'home');
  v_ship_price numeric;
  v_total numeric;
  v_number text;
  v_result jsonb;
  v_q record;
  v_delivery jsonb;
begin
  -- Client
  v_customer := jsonb_build_object(
    'name', left(trim(coalesce(v_in ->> 'name', '')), 200),
    'email', left(trim(coalesce(v_in ->> 'email', '')), 200),
    'phone', left(trim(coalesce(v_in ->> 'phone', '')), 60),
    'nif', left(trim(coalesce(v_in ->> 'nif', '')), 30),
    'address', left(trim(coalesce(v_in ->> 'address', '')), 300),
    'zip', left(trim(coalesce(v_in ->> 'zip', '')), 20),
    'city', left(trim(coalesce(v_in ->> 'city', '')), 120),
    'country', left(trim(coalesce(v_in ->> 'country', 'Espanya')), 60)
  );
  if v_customer ->> 'name' = '' or v_customer ->> 'address' = ''
     or (v_customer ->> 'email') !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
    raise exception 'Falten dades de contacte o d''enviament.';
  end if;

  -- Fre contra abusos: com a màxim 5 comandes per correu cada 10 minuts.
  if (select count(*) from orders o
      where lower(o.customer ->> 'email') = lower(v_customer ->> 'email')
        and o.created_at > now() - interval '10 minutes') >= 5 then
    raise exception 'Massa comandes seguides. Torna-ho a provar d''aquí a uns minuts.';
  end if;

  -- Línies (preus i descomptes per volum de la base de dades)
  for v_item in select e.value from jsonb_array_elements(coalesce(payload -> 'lines', '[]'::jsonb)) as e(value) limit 50 loop
    select pr.id, pr.data into v_p from products pr where pr.id = v_item ->> 'id' and pr.status = 'active';
    if not found then continue; end if;
    v_qty := least(99, greatest(1, coalesce((v_item ->> 'qty')::int, 1)));
    v_price := (v_p.data ->> 'price')::numeric;
    select coalesce(max((t.value ->> 'off')::numeric) filter (where (t.value ->> 'min')::int <= v_qty), 0)
      into v_off
      from jsonb_array_elements(coalesce(v_p.data -> 'tiers', '[]'::jsonb)) as t(value);
    v_unit := round(v_price * (1 - v_off), 2);
    v_line := round(v_unit * v_qty, 2);
    v_subtotal := v_subtotal + v_line;
    if coalesce((v_p.data ->> 'oversize')::boolean, false) then
      v_oversize := true;
      v_fixed := v_fixed + coalesce((v_p.data ->> 'shipFixed')::numeric, 0) * v_qty;
    else
      v_kg := v_kg + coalesce((v_p.data ->> 'weight')::numeric, 1) * v_qty;
    end if;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'id', v_p.id, 'sku', v_p.data ->> 'sku', 'name', v_p.data ->> 'name', 'variant', v_p.data ->> 'variant',
      'qty', v_qty, 'unit', v_unit, 'total', v_line
    ));
  end loop;
  if jsonb_array_length(v_lines) = 0 then
    raise exception 'La cistella és buida.';
  end if;

  -- Enviament
  v_country := v_customer ->> 'country';
  v_zip := v_customer ->> 'zip';
  if v_method = 'pickup' then
    if not coalesce((v_ship -> 'pickup' ->> 'enabled')::boolean, false) then
      raise exception 'La recollida al taller no està disponible.';
    end if;
    v_ship_price := 0;
  elsif v_method = 'carrier' then
    -- Transportista triat per preu real: el preu és el que el servidor va guardar
    -- a shipping_quotes (mateix pes, mateix país i mateix codi postal, i no caducat).
    if not coalesce((v_ship -> 'packlink' ->> 'enabled')::boolean, false) then
      raise exception 'Aquesta opció d''enviament no està disponible.';
    end if;
    if v_oversize then
      raise exception 'Aquesta comanda es prepara per agència: escriu-nos a marketingsnowtrike@gmail.com.';
    end if;
    if coalesce(payload ->> 'quote', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Tria un transportista.';
    end if;
    select * into v_q from shipping_quotes sq where sq.id = (payload ->> 'quote')::uuid and sq.expires_at > now();
    if not found or v_q.country <> v_country or v_q.zip <> v_zip or abs(v_q.kg - round(v_kg, 3)) > 0.005 then
      raise exception 'El preu d''enviament ha caducat. Torna a triar el transportista.';
    end if;
    v_ship_price := v_q.price;
    v_zone_id := case
      when v_country = 'Espanya' and left(v_zip, 2) = '07' then 'balears'
      when v_country = 'Espanya' then 'peninsula'
      when v_country = 'Portugal' then 'portugal'
      else 'ue'
    end;
  else
    v_zone_id := case
      when v_country = 'Espanya' and left(v_zip, 2) = '07' then 'balears'
      when v_country = 'Espanya' and left(v_zip, 2) in ('35', '38', '51', '52') then null
      when v_country = 'Espanya' then 'peninsula'
      when v_country = 'Portugal' then 'portugal'
      when v_country in ('Itàlia', 'França', 'Alemanya') then 'ue'
      else null
    end;
    select z.value into v_zone
      from jsonb_array_elements(coalesce(v_ship -> 'zones', '[]'::jsonb)) as z(value)
      where z.value ->> 'id' = v_zone_id and coalesce((z.value ->> 'enabled')::boolean, false);
    if v_zone is null then
      raise exception 'De moment no enviem a aquesta adreça. Escriu-nos a marketingsnowtrike@gmail.com.';
    end if;
    select min(i) into v_idx from generate_subscripts(v_brackets, 1) as g(i) where v_kg <= v_brackets[i];
    if v_kg > 0 and v_idx is null then
      raise exception 'La comanda pesa més de 30 kg. Escriu-nos a marketingsnowtrike@gmail.com.';
    end if;
    v_base := case when v_kg > 0 then (v_zone -> 'rates' ->> (v_idx - 1))::numeric else 0 end;
    if v_method = 'express' then
      if coalesce((v_zone ->> 'express')::numeric, 0) <= 0 or v_oversize then
        raise exception 'L''enviament express no està disponible per a aquesta comanda.';
      end if;
      v_ship_price := v_base + (v_zone ->> 'express')::numeric;
    elsif v_method = 'home' then
      v_ship_price := case
        when coalesce((v_zone ->> 'freeFrom')::numeric, 0) > 0 and v_subtotal >= (v_zone ->> 'freeFrom')::numeric then 0
        else v_base
      end + v_fixed;
    else
      raise exception 'Aquesta opció d''enviament no està disponible.';
    end if;
  end if;

  v_delivery := case when v_method = 'carrier' then jsonb_build_object(
      'method', 'carrier',
      'name', left(v_q.carrier || ' · ' || v_q.name, 120),
      'carrier', v_q.carrier, 'service', v_q.name, 'serviceId', v_q.service_id,
      'transitHours', v_q.transit_hours, 'quoteId', v_q.id, 'packages', v_q.packages,
      'zone', v_zone_id, 'kg', round(v_kg, 3), 'oversize', false)
    else jsonb_build_object(
      'method', v_method,
      'name', case v_method when 'home' then 'Enviament a domicili' when 'express' then 'Express 24 h' else 'Recollida al taller' end,
      'zone', v_zone_id, 'kg', round(v_kg, 3), 'oversize', v_oversize) end;

  v_total := round(v_subtotal + v_ship_price, 2);
  v_number := 'ST-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('order_seq')::text, 4, '0');

  insert into orders as o (number, status, method, customer, lines, subtotal, shipping, total, vat, delivery)
  values (
    v_number, 'nova', left(coalesce(payload ->> 'method', ''), 20), v_customer, v_lines,
    round(v_subtotal, 2), round(v_ship_price, 2), v_total, round(v_total - v_total / (1 + v_vat), 2),
    v_delivery
  )
  returning to_jsonb(o.*) into v_result;
  return v_result;
end;
$$;

revoke all on function public.place_order(jsonb) from public;
grant execute on function public.place_order(jsonb) to anon, authenticated;

-- ---------- Seguiment: afegeix les hores de trànsit del transportista triat ----------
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
    'transitHours', nullif(o.delivery ->> 'transitHours', '')::int,
    'carrier', case when coalesce(o.label ->> 'provider', '') = 'prova' then '' else coalesce(nullif(o.label ->> 'carrier', ''), o.delivery ->> 'carrier', '') end,
    'tracking', case when coalesce(o.label ->> 'provider', '') = 'prova' then '' else coalesce(o.label ->> 'tracking', '') end,
    'trackingUrl', case when coalesce(o.label ->> 'provider', '') = 'prova' then '' else v_url end,
    'carrierStatus', coalesce(o.carrier_status, '')
  );
end;
$$;

revoke all on function public.track_order(text, text) from public;
grant execute on function public.track_order(text, text) to anon, authenticated;
