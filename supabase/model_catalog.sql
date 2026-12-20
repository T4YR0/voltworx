-- VOLT WORX public model catalogue
create table if not exists public.model_catalog (
 id text primary key, brand text not null, name text not null, variant text not null default '',
 wh text, volt text, rated text, peak text, weight text, range text, tyres text, brakes text,
 suspension text, status text not null default 'Datenprüfung offen', source text, notes text,
 published boolean not null default true, updated_at timestamptz not null default now()
);
alter table public.model_catalog enable row level security;
revoke all on table public.model_catalog from anon, authenticated;
grant select on table public.model_catalog to anon, authenticated;
drop policy if exists "Public can read published scooter models" on public.model_catalog;
create policy "Public can read published scooter models"
on public.model_catalog for select to anon, authenticated using (published = true);
-- No browser-side write access: admin permissions are added separately.
