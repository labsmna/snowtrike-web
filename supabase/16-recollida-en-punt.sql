-- =====================================================================
-- Recollida en punt o taquilla (InPost…)
-- Marca quins preus guardats pel servidor són de recollida en punt, perquè
-- la botiga demani al client quin punt vol. Es pot tornar a executar.
-- =====================================================================

alter table public.shipping_quotes add column if not exists pickup boolean not null default false;

select count(*) as columna_pickup
from information_schema.columns
where table_schema = 'public' and table_name = 'shipping_quotes' and column_name = 'pickup';
