-- VOLT WORX: Ausbau der Werkstattaufträge
-- Einmalig im Supabase SQL Editor ausführen.
-- Bestehende Aufträge bleiben erhalten; neue Felder werden ergänzt.

alter table public.repair_jobs add column if not exists job_number text;
alter table public.repair_jobs add column if not exists received_date date;
alter table public.repair_jobs add column if not exists promised_date date;
alter table public.repair_jobs add column if not exists labor_minutes integer not null default 0;
alter table public.repair_jobs add column if not exists labor_amount numeric(12,2) not null default 0;
alter table public.repair_jobs add column if not exists internal_notes text;
alter table public.repair_jobs add column if not exists customer_approved boolean not null default false;

alter table public.invoices add column if not exists job_id uuid null references public.repair_jobs(id) on delete set null;

create index if not exists repair_jobs_workspace_job_number_idx
  on public.repair_jobs(workspace_id, job_number);
create index if not exists invoices_workspace_job_id_idx
  on public.invoices(workspace_id, job_id);

-- Diagnoseberichte direkt einem Werkstattauftrag zuordnen.
alter table public.diagnostics add column if not exists job_id uuid null references public.repair_jobs(id) on delete set null;
create index if not exists diagnostics_workspace_job_id_idx on public.diagnostics(workspace_id, job_id);
