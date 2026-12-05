-- Snowtrike · tota la base de dades en un sol fitxer. NOMÉS per a un projecte de Supabase NOU i buit.


-- >>>>>>>>>> supabase/01-esquema.sql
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


-- >>>>>>>>>> supabase/02-dades.sql
-- =====================================================================
-- Snowtrike · base de dades a Supabase (2: dades inicials del catàleg)
-- Generat per tools/snowtrike-dades.js. Executa primer 01-esquema.sql.
-- NOMÉS per a un projecte de Supabase nou: en un projecte en marxa
-- sobreescriuria la configuració i els productes canviats des del panell.
-- =====================================================================

-- Administradors del panell: canvia aquest correu pel vostre (i afegiu-ne més).
insert into public.admins (email) values ($st$marketingsnowtrike@gmail.com$st$) on conflict do nothing;

insert into public.store (key, value) values ($st$config$st$, $st${"currency":"EUR","vat":0.21,"company":{"name":"Snowtrike","nif":"","address":"Sant Salvador de Guardiola (Barcelona)","registry":"","email":"marketingsnowtrike@gmail.com","phone":"+34 654 11 84 02"},"bank":{"holder":"Snowtrike","iban":""},"cancel":{"hours":24},"payments":{"plan3":true},"shipping":{"autoLabel":false,"prepDays":3,"pickup":{"enabled":true,"address":"Sant Salvador de Guardiola (Barcelona)"},"sendcloud":{"methodHome":"","methodExpress":""},"packlink":{"enabled":false},"flat":{"standard":true,"express":false,"maxKg":200},"zones":[{"id":"peninsula","name":"Península","enabled":true,"rates":[6.95,8.95,12.95,19.95,29.95],"freeFrom":0,"express":0,"flatStd":49,"flatExp":0},{"id":"balears","name":"Balears","enabled":true,"rates":[9.95,12.95,17.95,24.95,34.95],"freeFrom":0,"express":0,"flatStd":89,"flatExp":0},{"id":"portugal","name":"Portugal","enabled":true,"rates":[9.95,12.95,17.95,24.95,34.95],"freeFrom":0,"express":0,"flatStd":79,"flatExp":0},{"id":"ue","name":"França, Itàlia i Alemanya","enabled":true,"rates":[12.95,16.95,22.95,29.95,39.95],"freeFrom":0,"express":0,"flatStd":99,"flatExp":0}]},"countries":["Espanya","França","Portugal","Itàlia","Alemanya"]}$st$::jsonb)
  on conflict (key) do update set value = excluded.value, updated_at = now();
insert into public.store (key, value) values ($st$categories$st$, $st$[{"id":"trikes","name":"Snowtrikes","blurb":"La Snowtrike de sèrie i la personalitzada.","image":"media/shop-bike.jpg"},{"id":"recanvis","name":"Recanvis","blurb":"Esquís, suspensió i cockpit originals.","image":"media/part-fork.jpg"},{"id":"lifestyle","name":"Lifestyle","blurb":"La roba i els complements de la casa.","image":"media/riders.jpg"},{"id":"experiencies","name":"Experiències","blurb":"Jornades de prova i sortides amb l'equip.","image":"media/model-ride.jpg"}]$st$::jsonb)
  on conflict (key) do update set value = excluded.value, updated_at = now();
insert into public.store (key, value) values ($st$services$st$, $st$[]$st$::jsonb)
  on conflict (key) do update set value = excluded.value, updated_at = now();
insert into public.store (key, value) values ($st$customParts$st$, $st$[]$st$::jsonb)
  on conflict (key) do update set value = excluded.value, updated_at = now();
insert into public.store (key, value) values ($st$home$st$, $st${"heroImage":"","heroTitle":"","heroLead":"","i18n":{"es":{},"en":{},"fr":{}}}$st$::jsonb)
  on conflict (key) do update set value = excluded.value, updated_at = now();

insert into public.products (id, position, status, data) values ($st$snowtrike$st$, 0, $st$active$st$, $st${"stock":20,"status":"active","images":["media/shop-bike.jpg","media/model-main.jpg","media/studio.jpg"],"description":["Quadre d'alumini fet a Catalunya, forquilla Marzocchi Dirt Jumper, cockpit FSA + Pirate i tres esquís dissenyats per a ella."],"specs":{"Quadre":"Alumini","Forquilla":"Marzocchi Dirt Jumper","Cockpit":"FSA + Pirate","Esquís":"3"},"tiers":[],"related":[],"i18n":{"es":{},"en":{},"fr":{}},"art":"trike","id":"snowtrike","slug":"snowtrike","sku":"ST-STD","name":"Snowtrike","variant":"Groc llima","category":"trikes","price":3700,"weight":16,"plan3":true,"short":"La Snowtrike de descens per a la neu, de sèrie en groc llima."}$st$::jsonb)
  on conflict (id) do update set position = excluded.position, status = excluded.status, data = excluded.data, updated_at = now();
insert into public.products (id, position, status, data) values ($st$snowtrike-custom$st$, 1, $st$active$st$, $st${"stock":50,"status":"active","images":[],"description":[],"specs":{},"tiers":[],"related":[],"i18n":{"es":{},"en":{},"fr":{}},"art":"trike","id":"snowtrike-custom","slug":"snowtrike-personalitzada","sku":"ST-CUSTOM","name":"Snowtrike personalitzada","variant":"","category":"trikes","price":3990,"weight":16,"plan3":true,"badge":"A mida","short":"Tria els colors del quadre, dels esquís i dels punys, i posa-hi el teu nom o número.","options":{"choices":{"frame":["Groc llima","Negre mat","Blanc","Taronja","Vermell","Verd bosc"],"skis":["Negre","Blanc","Groc llima"],"grips":["Negre","Groc llima","Blanc"]},"textExtra":60,"textMax":12}}$st$::jsonb)
  on conflict (id) do update set position = excluded.position, status = excluded.status, data = excluded.data, updated_at = now();
insert into public.products (id, position, status, data) values ($st$skis-joc$st$, 2, $st$active$st$, $st${"stock":0,"status":"active","images":["media/part-skis.jpg"],"description":[],"specs":{},"tiers":[],"related":[],"i18n":{"es":{},"en":{},"fr":{}},"art":"trike","id":"skis-joc","slug":"joc-de-3-esquis","sku":"ST-SKI3","name":"Joc de 3 esquís","category":"recanvis","quote":true,"weight":6,"short":"El joc complet d'esquís originals: dos de darrere i un de davant."}$st$::jsonb)
  on conflict (id) do update set position = excluded.position, status = excluded.status, data = excluded.data, updated_at = now();
insert into public.products (id, position, status, data) values ($st$ski$st$, 3, $st$active$st$, $st${"stock":0,"status":"active","images":["media/part-ski.jpg"],"description":[],"specs":{},"tiers":[],"related":[],"i18n":{"es":{},"en":{},"fr":{}},"art":"trike","id":"ski","slug":"esqui-de-recanvi","sku":"ST-SKI1","name":"Esquí de recanvi","category":"recanvis","quote":true,"weight":2,"short":"Un esquí original per substituir el que s'hagi fet malbé."}$st$::jsonb)
  on conflict (id) do update set position = excluded.position, status = excluded.status, data = excluded.data, updated_at = now();
insert into public.products (id, position, status, data) values ($st$forquilla$st$, 4, $st$active$st$, $st${"stock":0,"status":"active","images":["media/part-fork.jpg"],"description":[],"specs":{},"tiers":[],"related":[],"i18n":{"es":{},"en":{},"fr":{}},"art":"trike","id":"forquilla","slug":"forquilla-marzocchi-dirt-jumper","sku":"ST-FORK","name":"Forquilla Marzocchi Dirt Jumper","category":"recanvis","quote":true,"weight":2.5,"short":"La mateixa forquilla que porta la Snowtrike de sèrie."}$st$::jsonb)
  on conflict (id) do update set position = excluded.position, status = excluded.status, data = excluded.data, updated_at = now();
insert into public.products (id, position, status, data) values ($st$cockpit$st$, 5, $st$active$st$, $st${"stock":0,"status":"active","images":["media/part-cockpit.jpg"],"description":[],"specs":{},"tiers":[],"related":[],"i18n":{"es":{},"en":{},"fr":{}},"art":"trike","id":"cockpit","slug":"cockpit-fsa-pirate","sku":"ST-COCK","name":"Cockpit FSA + Pirate","category":"recanvis","quote":true,"weight":1,"short":"Manillar i potència del muntatge original."}$st$::jsonb)
  on conflict (id) do update set position = excluded.position, status = excluded.status, data = excluded.data, updated_at = now();
insert into public.products (id, position, status, data) values ($st$dessuadora$st$, 6, $st$active$st$, $st${"stock":0,"status":"active","images":[],"description":[],"specs":{},"tiers":[],"related":[],"i18n":{"es":{},"en":{},"fr":{}},"art":"hoodie","id":"dessuadora","slug":"dessuadora-winter-riders","sku":"ST-HOOD","name":"Dessuadora Winter Riders","category":"lifestyle","quote":true,"weight":0.6,"sizes":["S","M","L","XL"],"short":"Dessuadora negra amb caputxa, logotip en groc llima a l'esquena i al pit."}$st$::jsonb)
  on conflict (id) do update set position = excluded.position, status = excluded.status, data = excluded.data, updated_at = now();
insert into public.products (id, position, status, data) values ($st$samarreta$st$, 7, $st$active$st$, $st${"stock":0,"status":"active","images":[],"description":[],"specs":{},"tiers":[],"related":[],"i18n":{"es":{},"en":{},"fr":{}},"art":"tee","id":"samarreta","slug":"samarreta-snowtrike","sku":"ST-TEE","name":"Samarreta Snowtrike","category":"lifestyle","quote":true,"weight":0.25,"sizes":["S","M","L","XL"],"short":"Samarreta blanca de cotó amb el logotip al pit."}$st$::jsonb)
  on conflict (id) do update set position = excluded.position, status = excluded.status, data = excluded.data, updated_at = now();
insert into public.products (id, position, status, data) values ($st$gorro$st$, 8, $st$active$st$, $st${"stock":0,"status":"active","images":[],"description":[],"specs":{},"tiers":[],"related":[],"i18n":{"es":{},"en":{},"fr":{}},"art":"beanie","id":"gorro","slug":"gorro-snowtrike","sku":"ST-BEAN","name":"Gorro Snowtrike","category":"lifestyle","quote":true,"weight":0.15,"short":"Gorro de punt groc llima amb etiqueta teixida. Talla única."}$st$::jsonb)
  on conflict (id) do update set position = excluded.position, status = excluded.status, data = excluded.data, updated_at = now();
insert into public.products (id, position, status, data) values ($st$gorra$st$, 9, $st$active$st$, $st${"stock":0,"status":"active","images":[],"description":[],"specs":{},"tiers":[],"related":[],"i18n":{"es":{},"en":{},"fr":{}},"art":"cap","id":"gorra","slug":"gorra-snowtrike","sku":"ST-CAP","name":"Gorra Snowtrike","category":"lifestyle","quote":true,"weight":0.15,"short":"Gorra negra de sis panells. Talla ajustable."}$st$::jsonb)
  on conflict (id) do update set position = excluded.position, status = excluded.status, data = excluded.data, updated_at = now();
insert into public.products (id, position, status, data) values ($st$adhesius$st$, 10, $st$active$st$, $st${"stock":0,"status":"active","images":[],"description":[],"specs":{},"tiers":[],"related":[],"i18n":{"es":{},"en":{},"fr":{}},"art":"stickers","id":"adhesius","slug":"pack-adhesius","sku":"ST-STK","name":"Pack d'adhesius","category":"lifestyle","quote":true,"weight":0.05,"short":"Adhesius per al casc, la furgo i la taula."}$st$::jsonb)
  on conflict (id) do update set position = excluded.position, status = excluded.status, data = excluded.data, updated_at = now();
insert into public.products (id, position, status, data) values ($st$jornada-prova$st$, 11, $st$active$st$, $st${"stock":0,"status":"active","images":["media/model-ride.jpg"],"description":[],"specs":{},"tiers":[],"related":[],"i18n":{"es":{},"en":{},"fr":{}},"art":"trike","id":"jornada-prova","slug":"jornada-de-prova","sku":"ST-TEST","name":"Jornada de prova","category":"experiencies","quote":true,"weight":0,"short":"Prova la Snowtrike a pista amb un rider de l'equip."}$st$::jsonb)
  on conflict (id) do update set position = excluded.position, status = excluded.status, data = excluded.data, updated_at = now();
insert into public.products (id, position, status, data) values ($st$sortida-riders$st$, 12, $st$active$st$, $st${"stock":0,"status":"active","images":["media/gallery-1.jpg"],"description":[],"specs":{},"tiers":[],"related":[],"i18n":{"es":{},"en":{},"fr":{}},"art":"trike","id":"sortida-riders","slug":"sortida-amb-riders","sku":"ST-RIDE","name":"Sortida amb riders","category":"experiencies","quote":true,"weight":0,"short":"Un dia de neu amb l'equip Snowtrike: pista, snowpark i trucs."}$st$::jsonb)
  on conflict (id) do update set position = excluded.position, status = excluded.status, data = excluded.data, updated_at = now();
insert into public.products (id, position, status, data) values ($st$targeta-regal$st$, 13, $st$active$st$, $st${"stock":0,"status":"active","images":[],"description":[],"specs":{},"tiers":[],"related":[],"i18n":{"es":{},"en":{},"fr":{}},"art":"gift","id":"targeta-regal","slug":"targeta-regal","sku":"ST-GIFT","name":"Targeta regal","category":"experiencies","quote":true,"weight":0,"short":"Regala una jornada de prova o una peça de la botiga."}$st$::jsonb)
  on conflict (id) do update set position = excluded.position, status = excluded.status, data = excluded.data, updated_at = now();

insert into public.announcements (id, position, active, data) values ($st$a-3mesos$st$, 0, true, $st${"id":"a-3mesos","placement":"bar","active":true,"link":"botiga.html#trikes","image":"","text":"Paga la teva Snowtrike en 3 mesos sense interessos","title":"","subtitle":"","cta":"","i18n":{"es":{"text":"Paga tu Snowtrike en 3 meses sin intereses"},"en":{"text":"Pay for your Snowtrike over 3 months, interest-free"},"fr":{"text":"Payez votre Snowtrike en 3 fois sans frais"}}}$st$::jsonb)
  on conflict (id) do update set position = excluded.position, active = excluded.active, data = excluded.data, updated_at = now();


-- >>>>>>>>>> supabase/03-pagaments.sql
-- =====================================================================
-- Snowtrike · base de dades a Supabase (3: pagaments i estoc)
-- Executa-ho després de 01 i 02. Es pot tornar a executar.
-- =====================================================================

-- Dades del pagament (Stripe) de cada comanda.
alter table public.orders add column if not exists payment jsonb;

-- Marca una comanda com a pagada i descompta l'estoc, tot de cop.
-- Només la crida la funció "botiga" quan Stripe confirma el cobrament
-- (o el panell, en una transferència). Si ja estava pagada, no fa res.
create or replace function public.mark_order_paid(p_number text, p_payment jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order orders;
  v_line jsonb;
begin
  select * into v_order from orders where number = p_number for update;
  if not found then
    raise exception 'La comanda % no existeix.', p_number;
  end if;
  if v_order.status <> 'nova' then
    return to_jsonb(v_order); -- ja estava pagada (o cancel·lada): no es repeteix
  end if;

  for v_line in select l.value from jsonb_array_elements(v_order.lines) as l(value) loop
    update products
       set data = jsonb_set(data, '{stock}', to_jsonb(greatest(0, coalesce((data ->> 'stock')::int, 0) - (v_line ->> 'qty')::int))),
           updated_at = now()
     where id = v_line ->> 'id';
  end loop;

  update orders
     set status = 'pagada', payment = coalesce(p_payment, '{}'::jsonb) || jsonb_build_object('paidAt', now())
   where number = p_number
  returning * into v_order;
  return to_jsonb(v_order);
end;
$$;

-- Només el servidor (clau de servei) la pot fer servir. Supabase dona permís
-- d'execució per defecte a tots els rols: cal treure'l també als usuaris connectats.
revoke all on function public.mark_order_paid(text, jsonb) from public, anon, authenticated;
grant execute on function public.mark_order_paid(text, jsonb) to service_role;

-- Versió per al panell: comprova que qui la crida és administrador.
create or replace function public.admin_mark_paid(p_number text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Cal ser administrador.';
  end if;
  return public.mark_order_paid(p_number, jsonb_build_object('method', 'manual'));
end;
$$;
revoke all on function public.admin_mark_paid(text) from public, anon;
-- (admin_mark_paid sí que la poden cridar els usuaris connectats, però comprova is_admin().)
grant execute on function public.admin_mark_paid(text) to authenticated;


-- >>>>>>>>>> supabase/04-avisos.sql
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


-- >>>>>>>>>> supabase/06-seguretat.sql
-- =====================================================================
-- Snowtrike · base de dades a Supabase (6: controls de seguretat)
-- Executa-ho després de 01 a 05. Es pot tornar a executar.
-- S'aplica a cada comanda i pressupost nou, vingui d'on vingui.
-- =====================================================================

create index if not exists orders_created_at_idx on public.orders (created_at desc);
create index if not exists quotes_created_at_idx on public.quotes (created_at desc);

-- ---------- Comandes ----------
create or replace function public.check_new_order()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_line jsonb;
  v_stock int;
  v_name text;
begin
  -- Només els dos pagaments que ofereix la botiga.
  if new.method is null or new.method not in ('card', 'transfer') then
    raise exception 'Forma de pagament no vàlida.';
  end if;

  -- Correu amb format correcte.
  if coalesce(new.customer ->> 'email', '') !~* '^[^@\s<>"]+@[^@\s<>"]+\.[a-z]{2,}$' then
    raise exception 'El correu electrònic no és vàlid.';
  end if;

  -- Fre contra comandes brossa: com a molt 60 comandes noves per hora en total.
  if (select count(*) from orders where created_at > now() - interval '1 hour') >= 60 then
    raise exception 'Ara mateix no podem acceptar més comandes. Torna-ho a provar d''aquí a una estona o escriu-nos a marketingsnowtrike@gmail.com.';
  end if;

  -- No es pot comprar més del que hi ha en estoc.
  for v_line in select l.value from jsonb_array_elements(new.lines) as l(value) loop
    select coalesce((p.data ->> 'stock')::int, 0), p.data ->> 'name'
      into v_stock, v_name
      from products p where p.id = v_line ->> 'id';
    if not found then
      raise exception 'Un dels productes ja no està disponible.';
    end if;
    if (v_line ->> 'qty')::int > v_stock then
      if v_stock <= 0 then
        raise exception '% s''ha esgotat. Treu-lo de la cistella per continuar.', v_name;
      end if;
      raise exception '%: només en queden %. Canvia la quantitat a la cistella.', v_name, v_stock;
    end if;
  end loop;

  return new;
end;
$$;
revoke all on function public.check_new_order() from public, anon, authenticated;

drop trigger if exists orders_check_new on public.orders;
create trigger orders_check_new before insert on public.orders
  for each row execute function public.check_new_order();

-- ---------- Pressupostos ----------
create or replace function public.check_new_quote()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(new.email, '') !~* '^[^@\s<>"]+@[^@\s<>"]+\.[a-z]{2,}$' then
    raise exception 'El correu electrònic no és vàlid.';
  end if;
  if length(trim(coalesce(new.name, ''))) < 2 then
    raise exception 'Falta el nom.';
  end if;
  if (select count(*) from quotes where created_at > now() - interval '1 hour') >= 30 then
    raise exception 'Ara mateix no podem acceptar més sol·licituds. Escriu-nos a marketingsnowtrike@gmail.com.';
  end if;
  return new;
end;
$$;
revoke all on function public.check_new_quote() from public, anon, authenticated;

drop trigger if exists quotes_check_new on public.quotes;
create trigger quotes_check_new before insert on public.quotes
  for each row execute function public.check_new_quote();


-- >>>>>>>>>> supabase/07-seguiment.sql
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


-- >>>>>>>>>> supabase/08-transportistes.sql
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


-- >>>>>>>>>> supabase/11-cancelacions.sql
-- =====================================================================
-- Snowtrike · base de dades a Supabase (11: cancel·lacions)
-- Executa-ho després de 01 a 10. Es pot tornar a executar.
-- El client pot cancel·lar mentre la comanda no hagi sortit del taller
-- (i dins el termini de Configuració, 24 h per defecte). El venedor, abans d'enviar-la.
-- =====================================================================

alter table public.orders add column if not exists cancelled_at timestamptz;
alter table public.orders add column if not exists cancel_by text;   -- 'client' o 'venedor'
alter table public.orders add column if not exists refund jsonb;     -- import reemborsat, id de Stripe...

-- Cancel·la la comanda i torna l'estoc (només si ja s'havia cobrat). Si ja és cancel·lada, no fa res.
-- Només la crida la funció "botiga" (clau de servei).
create or replace function public.cancel_order(p_number text, p_by text, p_refund jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order orders;
  v_line jsonb;
begin
  select * into v_order from orders where number = p_number for update;
  if not found then raise exception 'La comanda % no existeix.', p_number; end if;
  if v_order.status = 'cancel·lada' then return to_jsonb(v_order); end if;
  if v_order.status not in ('nova', 'pagada') then
    raise exception 'Aquesta comanda ja ha sortit i no es pot cancel·lar.';
  end if;

  if v_order.status = 'pagada' then
    for v_line in select l.value from jsonb_array_elements(v_order.lines) as l(value) loop
      update products
         set data = jsonb_set(data, '{stock}', to_jsonb(coalesce((data ->> 'stock')::int, 0) + (v_line ->> 'qty')::int)),
             updated_at = now()
       where id = v_line ->> 'id';
    end loop;
  end if;

  update orders
     set status = 'cancel·lada', cancelled_at = now(), cancel_by = left(coalesce(p_by, ''), 20),
         refund = p_refund
   where number = p_number
  returning * into v_order;
  return to_jsonb(v_order);
end;
$$;
revoke all on function public.cancel_order(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.cancel_order(text, text, jsonb) to service_role;

-- Consulta pública de la comanda (número + correu), ara també diu si es pot cancel·lar.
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
  v_hours int;
  v_until timestamptz;
  v_can boolean := false;
begin
  select * into o from orders
  where upper(number) = upper(btrim(coalesce(p_number, '')))
    and lower(customer ->> 'email') = lower(btrim(coalesce(p_email, '')))
  limit 1;
  if not found then return null; end if;

  v_url := coalesce(o.label ->> 'trackingUrl', '');
  if v_url !~ '^https://' then v_url := ''; end if;

  select coalesce(nullif((s.value -> 'cancel' ->> 'hours'), '')::int, 24) into v_hours from store s where s.key = 'config';
  v_hours := coalesce(v_hours, 24);
  -- Pagada: fins X hores després del cobrament i mentre no hi hagi etiqueta ni seguiment. Sense pagar: sempre.
  if o.status = 'nova' then
    v_can := true;
  elsif o.status = 'pagada' and o.label is null and o.shipped_at is null then
    v_until := coalesce((o.payment ->> 'paidAt')::timestamptz, o.created_at) + make_interval(hours => v_hours);
    v_can := now() <= v_until;
  end if;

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
    'carrierStatus', coalesce(o.carrier_status, ''),
    'cancellable', v_can,
    'cancelUntil', case when o.status = 'pagada' and v_can then v_until else null end,
    'cancelledAt', o.cancelled_at,
    'refunded', coalesce((o.refund ->> 'amount')::numeric, 0),
    'cancelHours', v_hours
  );
end;
$$;

revoke all on function public.track_order(text, text) from public;
grant execute on function public.track_order(text, text) to anon, authenticated;

-- Comprovació
select column_name from information_schema.columns
where table_schema = 'public' and table_name = 'orders' and column_name in ('cancelled_at', 'cancel_by', 'refund');


-- >>>>>>>>>> supabase/12-comptes.sql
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


-- >>>>>>>>>> supabase/13-enviament-gratis.sql
-- =====================================================================
-- Snowtrike · base de dades a Supabase (13: enviament gratuït i cost real)
-- Executa-ho després de 01 a 12. Es pot tornar a executar.
-- Guarda el que cobra realment el transportista (només el veu l'administrador)
-- i si el client ha tingut enviament gratuït per arribar a l'import mínim.
-- =====================================================================

alter table public.shipping_quotes add column if not exists raw_price numeric(10, 2);      -- el que cobra Packlink (amb IVA)
alter table public.shipping_quotes add column if not exists service_price numeric(10, 2);  -- preu del client abans del descompte
alter table public.shipping_quotes add column if not exists free_applied boolean not null default false;
alter table public.shipping_quotes add column if not exists free_from numeric(10, 2);
-- Correus enviats al client de cada comanda (quan s'ha enviat cada tipus).
alter table public.orders add column if not exists email_log jsonb not null default '{}'::jsonb;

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
    'country', left(trim(coalesce(v_in ->> 'country', 'Espanya')), 60),
    'lang', case when v_in ->> 'lang' in ('ca', 'es', 'en', 'fr') then v_in ->> 'lang' else 'ca' end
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
    -- Un preu gratuït només val si la comanda arriba a l'import mínim amb què es va calcular.
    if v_q.free_applied and v_subtotal < coalesce(v_q.free_from, 0) then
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
      'carrierCost', v_q.raw_price, 'free', v_q.free_applied, 'serviceCost', v_q.service_price,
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

-- Comprovació
select count(*) as columnes_noves from information_schema.columns
where table_schema = 'public' and table_name = 'shipping_quotes' and column_name in ('raw_price', 'service_price', 'free_applied', 'free_from');
select count(*) as columna_correus from information_schema.columns where table_schema = 'public' and table_name = 'orders' and column_name = 'email_log';


-- >>>>>>>>>> supabase/14-factures.sql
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


-- >>>>>>>>>> supabase/16-recollida-en-punt.sql
-- =====================================================================
-- Recollida en punt o taquilla (InPost…)
-- Marca quins preus guardats pel servidor són de recollida en punt, perquè
-- la botiga demani al client quin punt vol. Es pot tornar a executar.
-- =====================================================================

alter table public.shipping_quotes add column if not exists pickup boolean not null default false;

select count(*) as columna_pickup
from information_schema.columns
where table_schema = 'public' and table_name = 'shipping_quotes' and column_name = 'pickup';


-- >>>>>>>>>> supabase/17-marqueting.sql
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


-- >>>>>>>>>> supabase/18-estandard-rapid.sql
-- =====================================================================
-- Snowtrike · base de dades a Supabase (18: enviament estàndard i ràpid)
-- Executa-ho després de 01 a 17. Es pot tornar a executar.
-- El preu propi de cada zona surt de Configuració; mai del navegador.
-- =====================================================================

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
  v_flat_cfg jsonb;
  v_std numeric := 0;
  v_exp numeric := 0;
  v_flat boolean := false;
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
    'country', left(trim(coalesce(v_in ->> 'country', 'Espanya')), 60),
    'lang', case when v_in ->> 'lang' in ('ca', 'es', 'en', 'fr') then v_in ->> 'lang' else 'ca' end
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
    -- Un preu gratuït només val si la comanda arriba a l'import mínim amb què es va calcular.
    if v_q.free_applied and v_subtotal < coalesce(v_q.free_from, 0) then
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
    -- Preu propi de l'enviament estàndard i ràpid (mateixa regla que js/shipping.js, flatFor).
    v_flat_cfg := coalesce(v_ship -> 'flat', '{}'::jsonb);
    if not v_oversize and v_kg <= coalesce(nullif((v_flat_cfg ->> 'maxKg')::numeric, 0), 30) then
      if coalesce((v_flat_cfg ->> 'standard')::boolean, false) then
        v_std := coalesce((v_zone ->> 'flatStd')::numeric, 0);
      end if;
      if coalesce((v_flat_cfg ->> 'express')::boolean, false) then
        v_exp := coalesce((v_zone ->> 'flatExp')::numeric, 0);
      end if;
    end if;
    v_flat := v_std > 0 or v_exp > 0;

    if v_flat then
      if v_method = 'home' and v_std > 0 then
        v_ship_price := case
          when coalesce((v_zone ->> 'freeFrom')::numeric, 0) > 0 and v_subtotal >= (v_zone ->> 'freeFrom')::numeric then 0
          else v_std
        end;
      elsif v_method = 'express' and v_exp > 0 then
        v_ship_price := v_exp;
      else
        raise exception 'Aquesta opció d''enviament no està disponible.';
      end if;
    else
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
  end if;

  v_delivery := case when v_method = 'carrier' then jsonb_build_object(
      'method', 'carrier',
      'name', left(v_q.carrier || ' · ' || v_q.name, 120),
      'carrier', v_q.carrier, 'service', v_q.name, 'serviceId', v_q.service_id,
      'transitHours', v_q.transit_hours, 'quoteId', v_q.id, 'packages', v_q.packages,
      'carrierCost', v_q.raw_price, 'free', v_q.free_applied, 'serviceCost', v_q.service_price,
      'zone', v_zone_id, 'kg', round(v_kg, 3), 'oversize', false)
    else jsonb_build_object(
      'method', v_method,
      'name', case
        -- En l'idioma del client: aquest nom surt a Stripe, als correus i a la factura.
        when v_flat then case v_customer ->> 'lang'
          when 'es' then case v_method when 'express' then 'Envío rápido' else 'Envío estándar' end
          when 'en' then case v_method when 'express' then 'Express delivery' else 'Standard delivery' end
          when 'fr' then case v_method when 'express' then 'Livraison express' else 'Livraison standard' end
          else case v_method when 'express' then 'Enviament ràpid' else 'Enviament estàndard' end
        end
        when v_method = 'home' then 'Enviament a domicili'
        when v_method = 'express' then 'Express 24 h'
        else 'Recollida al taller' end,
      'flat', v_flat,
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

-- Comprovació
select position('flatStd' in pg_get_functiondef('public.place_order(jsonb)'::regprocedure)) > 0 as enviament_estandard_rapid;


-- >>>>>>>>>> supabase/20-snowtrike.sql
-- =====================================================================
-- Snowtrike · base de dades a Supabase (20: regles pròpies de Snowtrike)
-- Executa-ho després de 01 a 18. Es pot tornar a executar.
-- Afegeix a la comanda:
--   · la Snowtrike personalitzada: colors d'una llista tancada i text opcional
--     amb suplement (tot surt del producte: options.choices, textExtra, textMax);
--   · la talla de la roba (sizes);
--   · els productes amb preu a consultar (quote) no es poden comprar;
--   · el pagament en 3 mesos (plan = '3m'), només amb targeta.
-- Com sempre, el preu el calcula la base de dades, mai el navegador.
-- =====================================================================

alter table public.orders add column if not exists plan text not null default '';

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
  v_flat_cfg jsonb;
  v_std numeric := 0;
  v_exp numeric := 0;
  v_flat boolean := false;
  v_variant text;
  v_opts jsonb;
  v_o jsonb;
  v_sel jsonb;
  v_k text;
  v_text text;
  v_plan text;
begin
  -- v_q ha de tenir forma encara que no hi hagi transportista (si no, falla en muntar l'enviament).
  select * into v_q from shipping_quotes sq where false;
  -- Client
  v_customer := jsonb_build_object(
    'name', left(trim(coalesce(v_in ->> 'name', '')), 200),
    'email', left(trim(coalesce(v_in ->> 'email', '')), 200),
    'phone', left(trim(coalesce(v_in ->> 'phone', '')), 60),
    'nif', left(trim(coalesce(v_in ->> 'nif', '')), 30),
    'address', left(trim(coalesce(v_in ->> 'address', '')), 300),
    'zip', left(trim(coalesce(v_in ->> 'zip', '')), 20),
    'city', left(trim(coalesce(v_in ->> 'city', '')), 120),
    'country', left(trim(coalesce(v_in ->> 'country', 'Espanya')), 60),
    'lang', case when v_in ->> 'lang' in ('ca', 'es', 'en', 'fr') then v_in ->> 'lang' else 'ca' end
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
    -- Productes amb preu a consultar: no es poden comprar, es demana pressupost.
    if coalesce((v_p.data ->> 'quote')::boolean, false) or coalesce((v_p.data ->> 'price')::numeric, 0) <= 0 then
      raise exception '%: el preu és a consultar. Demana''ns pressupost.', v_p.data ->> 'name';
    end if;
    v_qty := least(99, greatest(1, coalesce((v_item ->> 'qty')::int, 1)));
    v_price := (v_p.data ->> 'price')::numeric;
    select coalesce(max((t.value ->> 'off')::numeric) filter (where (t.value ->> 'min')::int <= v_qty), 0)
      into v_off
      from jsonb_array_elements(coalesce(v_p.data -> 'tiers', '[]'::jsonb)) as t(value);
    v_unit := round(v_price * (1 - v_off), 2);
    v_variant := v_p.data ->> 'variant';
    v_opts := null;
    v_sel := coalesce(v_item -> 'options', '{}'::jsonb);
    -- Snowtrike personalitzada: colors d'una llista tancada i text opcional (amb suplement).
    if jsonb_typeof(v_p.data -> 'options' -> 'choices') = 'object' then
      v_o := v_p.data -> 'options';
      for v_k in select jsonb_object_keys(v_o -> 'choices') loop
        if not ((v_o -> 'choices' -> v_k) ? coalesce(v_sel ->> v_k, '')) then
          raise exception 'Tria els colors de la %.', v_p.data ->> 'name';
        end if;
      end loop;
      v_text := upper(trim(left(regexp_replace(coalesce(v_sel ->> 'text', ''), '[^A-Za-z0-9ÀÈÉÍÏÒÓÚÜÇÑàèéíïòóúüçñ .#-]', '', 'g'), coalesce((v_o ->> 'textMax')::int, 12))));
      v_opts := jsonb_build_object('frame', v_sel ->> 'frame', 'skis', v_sel ->> 'skis', 'grips', v_sel ->> 'grips', 'text', v_text);
      v_variant := 'Quadre ' || lower(v_sel ->> 'frame') || ' · Esquís ' || lower(v_sel ->> 'skis') || ' · Punys ' || lower(v_sel ->> 'grips')
        || case when v_text <> '' then ' · «' || v_text || '»' else '' end;
      if v_text <> '' then
        v_unit := v_unit + coalesce((v_o ->> 'textExtra')::numeric, 0);
      end if;
    end if;
    -- Roba amb talles.
    if jsonb_typeof(v_p.data -> 'sizes') = 'array' and jsonb_array_length(v_p.data -> 'sizes') > 0 then
      if not ((v_p.data -> 'sizes') ? coalesce(v_sel ->> 'size', '')) then
        raise exception 'Tria la talla de %.', v_p.data ->> 'name';
      end if;
      v_opts := jsonb_build_object('size', v_sel ->> 'size');
      v_variant := 'Talla ' || (v_sel ->> 'size');
    end if;
    v_line := round(v_unit * v_qty, 2);
    v_subtotal := v_subtotal + v_line;
    if coalesce((v_p.data ->> 'oversize')::boolean, false) then
      v_oversize := true;
      v_fixed := v_fixed + coalesce((v_p.data ->> 'shipFixed')::numeric, 0) * v_qty;
    else
      v_kg := v_kg + coalesce((v_p.data ->> 'weight')::numeric, 1) * v_qty;
    end if;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'id', v_p.id, 'sku', v_p.data ->> 'sku', 'name', v_p.data ->> 'name', 'variant', v_variant, 'options', v_opts,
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
    -- Un preu gratuït només val si la comanda arriba a l'import mínim amb què es va calcular.
    if v_q.free_applied and v_subtotal < coalesce(v_q.free_from, 0) then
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
    -- Preu propi de l'enviament estàndard i ràpid (mateixa regla que js/shipping.js, flatFor).
    v_flat_cfg := coalesce(v_ship -> 'flat', '{}'::jsonb);
    if not v_oversize and v_kg <= coalesce(nullif((v_flat_cfg ->> 'maxKg')::numeric, 0), 30) then
      if coalesce((v_flat_cfg ->> 'standard')::boolean, false) then
        v_std := coalesce((v_zone ->> 'flatStd')::numeric, 0);
      end if;
      if coalesce((v_flat_cfg ->> 'express')::boolean, false) then
        v_exp := coalesce((v_zone ->> 'flatExp')::numeric, 0);
      end if;
    end if;
    v_flat := v_std > 0 or v_exp > 0;

    if v_flat then
      if v_method = 'home' and v_std > 0 then
        v_ship_price := case
          when coalesce((v_zone ->> 'freeFrom')::numeric, 0) > 0 and v_subtotal >= (v_zone ->> 'freeFrom')::numeric then 0
          else v_std
        end;
      elsif v_method = 'express' and v_exp > 0 then
        v_ship_price := v_exp;
      else
        raise exception 'Aquesta opció d''enviament no està disponible.';
      end if;
    else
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
  end if;

  v_delivery := case when v_method = 'carrier' then jsonb_build_object(
      'method', 'carrier',
      'name', left(v_q.carrier || ' · ' || v_q.name, 120),
      'carrier', v_q.carrier, 'service', v_q.name, 'serviceId', v_q.service_id,
      'transitHours', v_q.transit_hours, 'quoteId', v_q.id, 'packages', v_q.packages,
      'carrierCost', v_q.raw_price, 'free', v_q.free_applied, 'serviceCost', v_q.service_price,
      'zone', v_zone_id, 'kg', round(v_kg, 3), 'oversize', false)
    else jsonb_build_object(
      'method', v_method,
      'name', case
        -- En l'idioma del client: aquest nom surt a Stripe, als correus i a la factura.
        when v_flat then case v_customer ->> 'lang'
          when 'es' then case v_method when 'express' then 'Envío rápido' else 'Envío estándar' end
          when 'en' then case v_method when 'express' then 'Express delivery' else 'Standard delivery' end
          when 'fr' then case v_method when 'express' then 'Livraison express' else 'Livraison standard' end
          else case v_method when 'express' then 'Enviament ràpid' else 'Enviament estàndard' end
        end
        when v_method = 'home' then 'Enviament a domicili'
        when v_method = 'express' then 'Express 24 h'
        else 'Recollida al taller' end,
      'flat', v_flat,
      'zone', v_zone_id, 'kg', round(v_kg, 3), 'oversize', v_oversize) end;

  v_total := round(v_subtotal + v_ship_price, 2);
  -- Pagament en 3 mesos sense interessos (Klarna, a través de Stripe): només amb targeta.
  v_plan := case when payload ->> 'plan' = '3m' then '3m' else '' end;
  if v_plan = '3m' then
    if coalesce(payload ->> 'method', '') <> 'card' or not coalesce((v_cfg -> 'payments' ->> 'plan3')::boolean, false) then
      raise exception 'El pagament en 3 mesos només és amb targeta.';
    end if;
  end if;
  v_number := 'ST-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('order_seq')::text, 4, '0');

  insert into orders as o (number, status, method, customer, lines, subtotal, shipping, total, vat, delivery, plan)
  values (
    v_number, 'nova', left(coalesce(payload ->> 'method', ''), 20), v_customer, v_lines,
    round(v_subtotal, 2), round(v_ship_price, 2), v_total, round(v_total - v_total / (1 + v_vat), 2),
    v_delivery, v_plan
  )
  returning to_jsonb(o.*) into v_result;
  return v_result;
end;
$$;

-- Comprovació
select position('textExtra' in pg_get_functiondef('public.place_order(jsonb)'::regprocedure)) > 0 as snowtrike_personalitzada;

alter function public.stamp_order_dates() set search_path = public;

-- La funció "botiga" fa servir la clau de servei: ha de poder llegir i escriure totes les taules.
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;
