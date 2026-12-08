-- Customer users: new type "consultant" (the customer's own consultants). The role checks of customer_members and
-- customer_invites are replaced to include it; no rows change.
alter table public.customer_members drop constraint if exists customer_members_role_check;
alter table public.customer_members add constraint customer_members_role_check
  check (role in ('admin', 'project_manager', 'key_user', 'consultant', 'final_user', 'viewer'));
alter table public.customer_invites drop constraint if exists customer_invites_role_check;
alter table public.customer_invites add constraint customer_invites_role_check
  check (role in ('admin', 'project_manager', 'key_user', 'consultant', 'final_user', 'viewer'));
