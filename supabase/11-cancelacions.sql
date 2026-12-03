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
