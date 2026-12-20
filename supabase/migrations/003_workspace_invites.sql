-- VOLT WORX: einmalige Einladungslinks für bestehende Werkstätten
-- Im Supabase SQL Editor ausführen. Bestehende Tabellen und Datensätze bleiben unberührt.

create table if not exists public.workspace_invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  token_hash text not null unique,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_at timestamptz,
  accepted_by uuid references auth.users(id) on delete set null
);

alter table public.workspace_invites enable row level security;
revoke all on table public.workspace_invites from anon, authenticated;

create or replace function public.create_workspace_invite(p_token_hash text)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_workspace_id uuid;
  v_expires_at timestamptz := now() + interval '7 days';
begin
  if auth.uid() is null then
    raise exception 'Bitte zuerst anmelden.';
  end if;
  if p_token_hash is null or length(p_token_hash) <> 64 then
    raise exception 'Ungültiger Einladungstoken.';
  end if;

  select wm.workspace_id into v_workspace_id
  from public.workspace_members wm
  where wm.user_id = auth.uid()
    limit 1;

  if v_workspace_id is null then
    raise exception 'Du bist keiner Werkstatt zugeordnet.';
  end if;

  insert into public.workspace_invites(workspace_id, token_hash, created_by, expires_at)
  values (v_workspace_id, p_token_hash, auth.uid(), v_expires_at);

  return v_expires_at;
end;
$$;

create or replace function public.accept_workspace_invite(p_token_hash text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_workspace_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Bitte zuerst anmelden.';
  end if;
  if p_token_hash is null or length(p_token_hash) <> 64 then
    raise exception 'Ungültiger Einladungslink.';
  end if;

  select wi.workspace_id into v_workspace_id
  from public.workspace_invites wi
  where wi.token_hash = p_token_hash
    and wi.accepted_at is null
    and wi.expires_at > now()
  for update;

  if v_workspace_id is null then
    raise exception 'Der Einladungslink ist ungültig, abgelaufen oder bereits verwendet.';
  end if;

  if exists (
    select 1 from public.workspace_members wm
    where wm.user_id = auth.uid() and wm.workspace_id <> v_workspace_id
  ) then
    raise exception 'Dieses Konto ist bereits einer anderen Werkstatt zugeordnet. Verwende dafür ein separates Konto.';
  end if;

  if not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = v_workspace_id and wm.user_id = auth.uid()
  ) then
    insert into public.workspace_members(workspace_id, user_id, role)
    values (v_workspace_id, auth.uid(), 'member');
  end if;

  update public.workspace_invites
  set accepted_at = now(), accepted_by = auth.uid()
  where token_hash = p_token_hash and accepted_at is null;

  return v_workspace_id;
end;
$$;

revoke all on function public.create_workspace_invite(text) from public, anon;
revoke all on function public.accept_workspace_invite(text) from public, anon;
grant execute on function public.create_workspace_invite(text) to authenticated;
grant execute on function public.accept_workspace_invite(text) to authenticated;
