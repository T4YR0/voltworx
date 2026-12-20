-- VOLT WORX: stabile Zuordnung zwischen lokalen Datensatz-IDs und Supabase-UUIDs
-- Bestehende Datensätze bleiben erhalten; local_id ist zunächst nullable.
alter table public.customers add column if not exists local_id text;
alter table public.vehicles add column if not exists local_id text;
alter table public.repair_jobs add column if not exists local_id text;
alter table public.diagnostics add column if not exists local_id text;
alter table public.service_entries add column if not exists local_id text;
alter table public.model_reports add column if not exists local_id text;

-- Pro Werkstatt darf jede lokale ID nur einmal vorkommen.
create unique index if not exists customers_workspace_local_id_uidx
  on public.customers (workspace_id, local_id);
create unique index if not exists vehicles_workspace_local_id_uidx
  on public.vehicles (workspace_id, local_id);
create unique index if not exists repair_jobs_workspace_local_id_uidx
  on public.repair_jobs (workspace_id, local_id);
create unique index if not exists diagnostics_workspace_local_id_uidx
  on public.diagnostics (workspace_id, local_id);
create unique index if not exists service_entries_workspace_local_id_uidx
  on public.service_entries (workspace_id, local_id);
create unique index if not exists model_reports_workspace_local_id_uidx
  on public.model_reports (workspace_id, local_id);
