-- Reuse saving approved by an admin for a case (from the reuse analysis). Proposals apply the active approval
-- as a "reuse" line; the case's activities and estimation factors are not changed.
create table if not exists public.case_reuse_approvals (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  include_conditional boolean not null default false,
  after_case_ids uuid[] not null default '{}',     -- cases implemented first (the conditional saving depends on them)
  source_case_ids uuid[] not null default '{}',    -- cases the reused objects come from
  std_saving numeric not null,                     -- standard development hours saved
  spec_dev numeric not null,                       -- standard development hours of the spec at approval
  sure_saving numeric not null default 0,
  conditional_saving numeric not null default 0,
  spec_hash text not null,                         -- spec content at approval (an edited spec makes it outdated)
  detail jsonb not null default '[]',              -- [{name, level, saving, evidence}]
  note text,
  approved_by uuid references auth.users(id),
  approved_at timestamptz not null default now(),
  revoked_by uuid references auth.users(id),
  revoked_at timestamptz
);
create unique index if not exists case_reuse_approvals_active on public.case_reuse_approvals(case_id) where revoked_at is null;
alter table public.case_reuse_approvals enable row level security;
drop policy if exists cra_read on public.case_reuse_approvals;
create policy cra_read on public.case_reuse_approvals for select to authenticated
  using (public.get_my_role() = 'admin' or exists (select 1 from public.cases c where c.id = case_id));
drop policy if exists cra_admin_write on public.case_reuse_approvals;
create policy cra_admin_write on public.case_reuse_approvals for all to authenticated
  using (public.get_my_role() = 'admin') with check (public.get_my_role() = 'admin');
