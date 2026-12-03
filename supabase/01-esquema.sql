-- =====================================================================
-- Snowtrike · base de dades a Supabase (1 de 2: estructura i seguretat)
-- Enganxa-ho sencer a Supabase > SQL Editor > New query i prem Run.
-- Es pot tornar a executar sense perdre dades.
-- =====================================================================

-- ---------- Administradors del panell ----------
-- Només els correus d'aquesta taula poden editar la botiga i veure comandes.
create table if not exists public.admins (
  email text primary key
);

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.admins
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- ---------- Catàleg ----------
-- Configuració, categories, serveis, peces de referència i portada:
-- una fila per clau, amb el contingut en JSON (el mateix format que la web).
create table if not exists public.store (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.products (
  id text primary key,
  position int not null default 0,
  status text not null default 'active' check (status in ('active', 'draft')),
  data jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.announcements (
  id text primary key,
  position int not null default 0,
  active boolean not null default false,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

-- ---------- Comandes i pressupostos ----------
create sequence if not exists public.order_seq;
create table if not exists public.orders (
  number text primary key,
  created_at timestamptz not null default now(),
  status text not null default 'nova' check (status in ('nova', 'pagada', 'enviada', 'lliurada', 'cancel·lada')),
  method text,
  customer jsonb not null,
  lines jsonb not null,
  subtotal numeric(10, 2) not null,
  shipping numeric(10, 2) not null,
  total numeric(10, 2) not null,
  vat numeric(10, 2) not null,
  delivery jsonb,
  label jsonb,
  label_error text,
  carrier_status text
);
create index if not exists orders_created_at on public.orders (created_at desc);
create index if not exists orders_email on public.orders ((customer ->> 'email'), created_at);

create sequence if not exists public.quote_seq;
create table if not exists public.quotes (
  ref text primary key,
  created_at timestamptz not null default now(),
  status text not null default 'nou' check (status in ('nou', 'respost', 'acceptat', 'descartat')),
  name text not null,
  email text not null,
  service text,
  qty text,
  part text,
  notes text
);
create index if not exists quotes_email on public.quotes (email, created_at);

-- ---------- Regles de seguretat (RLS) ----------
alter table public.admins enable row level security;
alter table public.store enable row level security;
alter table public.products enable row level security;
alter table public.announcements enable row level security;
alter table public.orders enable row level security;
alter table public.quotes enable row level security;

drop policy if exists "store: lectura pública" on public.store;
create policy "store: lectura pública" on public.store for select using (true);
drop policy if exists "store: només admin" on public.store;
create policy "store: només admin" on public.store for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "productes: actius per a tothom" on public.products;
create policy "productes: actius per a tothom" on public.products for select using (status = 'active' or public.is_admin());
drop policy if exists "productes: només admin" on public.products;
create policy "productes: només admin" on public.products for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "anuncis: actius per a tothom" on public.announcements;
create policy "anuncis: actius per a tothom" on public.announcements for select using (active or public.is_admin());
drop policy if exists "anuncis: només admin" on public.announcements;
create policy "anuncis: només admin" on public.announcements for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Comandes i pressupostos: els clients els creen amb les funcions de sota;
-- només l'administrador els pot veure i modificar.
drop policy if exists "comandes: només admin" on public.orders;
create policy "comandes: només admin" on public.orders for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "pressupostos: només admin" on public.quotes;
create policy "pressupostos: només admin" on public.quotes for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Permisos de l'API (els projectes nous els demanen explícits).
grant usage on schema public to anon, authenticated;
grant select on public.store, public.products, public.announcements to anon, authenticated;
grant insert, update, delete on public.store, public.products, public.announcements to authenticated;
grant select, update, delete on public.orders, public.quotes to authenticated;
revoke all on public.admins from anon, authenticated;

-- ---------- Crear una comanda ----------
-- El navegador només envia productes, quantitats, client i opció d'enviament.
-- Preus, descomptes per volum i enviament es calculen aquí, amb les dades de la
-- base de dades: el client no pot canviar el que paga. (Mateixa lògica que js/shipping.js.)
create or replace function public.place_order(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
-- Totes les variables porten el prefix v_ perquè no es confonguin amb columnes.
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

  -- Enviament (mateixa lògica que js/shipping.js)
  v_country := v_customer ->> 'country';
  v_zip := v_customer ->> 'zip';
  if v_method = 'pickup' then
    if not coalesce((v_ship -> 'pickup' ->> 'enabled')::boolean, false) then
      raise exception 'La recollida al taller no està disponible.';
    end if;
    v_ship_price := 0;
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

  v_total := round(v_subtotal + v_ship_price, 2);
  v_number := 'ST-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('order_seq')::text, 4, '0');

  insert into orders as o (number, status, method, customer, lines, subtotal, shipping, total, vat, delivery)
  values (
    v_number, 'nova', left(coalesce(payload ->> 'method', ''), 20), v_customer, v_lines,
    round(v_subtotal, 2), round(v_ship_price, 2), v_total, round(v_total - v_total / (1 + v_vat), 2),
    jsonb_build_object(
      'method', v_method,
      'name', case v_method when 'home' then 'Enviament a domicili' when 'express' then 'Express 24 h' else 'Recollida al taller' end,
      'zone', v_zone_id, 'kg', round(v_kg, 3), 'oversize', v_oversize
    )
  )
  returning to_jsonb(o.*) into v_result;
  return v_result;
end;
$$;

-- ---------- Demanar un pressupost ----------
create or replace function public.submit_quote(payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r text;
begin
  if trim(coalesce(payload ->> 'name', '')) = '' or coalesce(payload ->> 'email', '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Falten el nom o el correu.';
  end if;
  if (select count(*) from quotes where lower(email) = lower(payload ->> 'email') and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'Has enviat moltes sol·licituds seguides. Escriu-nos a marketingsnowtrike@gmail.com.';
  end if;
  r := 'P-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('quote_seq')::text, 4, '0');
  insert into quotes (ref, name, email, service, qty, part, notes)
  values (
    r, left(trim(payload ->> 'name'), 200), left(trim(payload ->> 'email'), 200),
    left(payload ->> 'service', 40), left(payload ->> 'qty', 20),
    left(payload ->> 'part', 2000), left(payload ->> 'notes', 4000)
  );
  return jsonb_build_object('ref', r);
end;
$$;

revoke all on function public.place_order(jsonb) from public;
revoke all on function public.submit_quote(jsonb) from public;
grant execute on function public.place_order(jsonb) to anon, authenticated;
grant execute on function public.submit_quote(jsonb) to anon, authenticated;
grant execute on function public.is_admin() to anon, authenticated;

-- ---------- Fotos ----------
-- Carpeta pública "imatges": tothom les veu; només l'administrador en puja o n'esborra.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('imatges', 'imatges', true, 8388608, array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "imatges: admin puja" on storage.objects;
create policy "imatges: admin puja" on storage.objects for insert to authenticated with check (bucket_id = 'imatges' and public.is_admin());
drop policy if exists "imatges: admin modifica" on storage.objects;
create policy "imatges: admin modifica" on storage.objects for update to authenticated using (bucket_id = 'imatges' and public.is_admin());
drop policy if exists "imatges: admin esborra" on storage.objects;
create policy "imatges: admin esborra" on storage.objects for delete to authenticated using (bucket_id = 'imatges' and public.is_admin());
