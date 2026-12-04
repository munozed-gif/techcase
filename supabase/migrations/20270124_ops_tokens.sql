-- Short-lived operation tokens: let platform operations that run outside a user session (file intake,
-- queued case analysis) prove they were authorised by someone with database access. Only the SHA-256
-- of the token is stored; no RLS policy, so only the service role reads it.
create table if not exists public.ops_tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  scope text not null check (scope in ('upload', 'analysis')),
  note text,
  expires_at timestamptz not null,
  revoked boolean not null default false,
  used_count integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.ops_tokens enable row level security;
revoke all on public.ops_tokens from anon, authenticated;
