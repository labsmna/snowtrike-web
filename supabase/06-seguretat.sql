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
