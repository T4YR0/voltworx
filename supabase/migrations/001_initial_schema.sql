-- VOLT WORX initial multi-tenant schema
-- Apply in Supabase SQL Editor. All workshop records are isolated by workspace_id.
create extension if not exists pgcrypto;

create table if not exists public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 120),
  created_at timestamptz not null default now()
);

create table if not exists public.workspace_members (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner','admin','staff')),
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

create or replace function public.is_workspace_member(target_workspace uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = target_workspace and wm.user_id = auth.uid()
  );
$$;

create or replace function public.create_workspace(workspace_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare new_workspace_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if length(trim(coalesce(workspace_name,''))) < 2 then
    raise exception 'Workspace name is required';
  end if;
  insert into public.workspaces(name) values (trim(workspace_name))
  returning id into new_workspace_id;
  insert into public.workspace_members(workspace_id,user_id,role)
  values (new_workspace_id,auth.uid(),'owner');
  return new_workspace_id;
end;
$$;

revoke all on function public.is_workspace_member(uuid) from public;
grant execute on function public.is_workspace_member(uuid) to authenticated;

create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null,
  contact text,
  email text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.vehicles (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  customer_id uuid references public.customers(id) on delete set null,
  model_id text,
  brand text,
  model text,
  custom_name text,
  serial_number text,
  build_year integer,
  mileage numeric,
  details text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.repair_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  vehicle_id uuid references public.vehicles(id) on delete set null,
  description text not null,
  status text not null default 'Neu',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.diagnostics (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  vehicle_id uuid references public.vehicles(id) on delete cascade,
  code_or_reading text not null,
  result_note text,
  created_at timestamptz not null default now()
);

create table if not exists public.service_entries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  vehicle_id uuid references public.vehicles(id) on delete cascade,
  work_type text,
  work_performed text not null,
  parts_used text,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists public.model_reports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  brand text not null,
  model text not null,
  information text,
  created_at timestamptz not null default now()
);

-- Enable RLS on every private/workshop table.
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.customers enable row level security;
alter table public.vehicles enable row level security;
alter table public.repair_jobs enable row level security;
alter table public.diagnostics enable row level security;
alter table public.service_entries enable row level security;
alter table public.model_reports enable row level security;

-- A user can only see workspaces and memberships they belong to.
drop policy if exists "members can view their workspaces" on public.workspaces;
create policy "members can view their workspaces" on public.workspaces
for select to authenticated using (public.is_workspace_member(id));

drop policy if exists "members can view workspace membership" on public.workspace_members;
create policy "members can view workspace membership" on public.workspace_members
for select to authenticated using (public.is_workspace_member(workspace_id));

-- Membership creation is only possible through the create_workspace() RPC for now.
revoke insert, update, delete on public.workspace_members from authenticated;
revoke all on function public.create_workspace(text) from public;
grant execute on function public.create_workspace(text) to authenticated;

-- Standard workspace-scoped CRUD policies.
do $$
declare t text;
begin
  foreach t in array array['customers','vehicles','repair_jobs','diagnostics','service_entries','model_reports']
  loop
    execute format('drop policy if exists "workspace members can read %1$s" on public.%1$I', t);
    execute format('create policy "workspace members can read %1$s" on public.%1$I for select to authenticated using (public.is_workspace_member(workspace_id))', t);
    execute format('drop policy if exists "workspace members can insert %1$s" on public.%1$I', t);
    execute format('create policy "workspace members can insert %1$s" on public.%1$I for insert to authenticated with check (public.is_workspace_member(workspace_id))', t);
    execute format('drop policy if exists "workspace members can update %1$s" on public.%1$I', t);
    execute format('create policy "workspace members can update %1$s" on public.%1$I for update to authenticated using (public.is_workspace_member(workspace_id)) with check (public.is_workspace_member(workspace_id))', t);
    execute format('drop policy if exists "workspace members can delete %1$s" on public.%1$I', t);
    execute format('create policy "workspace members can delete %1$s" on public.%1$I for delete to authenticated using (public.is_workspace_member(workspace_id))', t);
  end loop;
end $$;

grant select on public.workspaces, public.workspace_members to authenticated;
grant select, insert, update, delete on public.customers, public.vehicles, public.repair_jobs,
  public.diagnostics, public.service_entries, public.model_reports to authenticated;
