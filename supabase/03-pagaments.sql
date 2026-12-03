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
