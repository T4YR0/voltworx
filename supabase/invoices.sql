-- VOLT WORX: Rechnungsverwaltung
-- Einmalig im Supabase SQL Editor ausführen.
create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  local_id text not null,
  invoice_number text not null,
  customer_id uuid null references public.customers(id) on delete set null,
  vehicle_id uuid null references public.vehicles(id) on delete set null,
  invoice_date date,
  due_date date,
  service_date date,
  payment_terms text,
  status text not null default 'Offen',
  items jsonb not null default '[]'::jsonb,
  tax_rate numeric(5,2) not null default 19,
  subtotal numeric(12,2) not null default 0,
  tax_amount numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  notes text,
  customer_snapshot jsonb not null default '{}'::jsonb,
  vehicle_snapshot jsonb,
  sender jsonb not null default '{}'::jsonb,
  job_description text,
  paid_at date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint invoices_workspace_local_unique unique (workspace_id, local_id),
  constraint invoices_workspace_number_unique unique (workspace_id, invoice_number)
);
alter table public.invoices enable row level security;
drop policy if exists "Workspace members can access invoices" on public.invoices;
create policy "Workspace members can access invoices"
on public.invoices
for all
to authenticated
using (
  exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = invoices.workspace_id
      and wm.user_id = auth.uid()
  )
)
with check (
  exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = invoices.workspace_id
      and wm.user_id = auth.uid()
  )
);
grant select, insert, update, delete on public.invoices to authenticated;

-- Ergänzung für bestehende Installationen:
alter table public.invoices add column if not exists service_date date;
alter table public.invoices add column if not exists payment_terms text;
