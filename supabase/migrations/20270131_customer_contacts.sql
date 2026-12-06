-- Customer directory: the people of a customer (name + e-mail), whether or not they have an account or were invited,
-- available wherever the platform sends e-mail (questions for the customer, technical report, ...), so nobody types
-- them again. customer_directory() merges, by e-mail:
--   customer_contacts (added by hand or saved from a send)  +  account owner / customer_members (access)  +
--   customer_invites  +  customers.contact_name / contact_email
-- and says for each person: has_account (a platform user with that e-mail), has_access (member / owner),
-- invite_status (pending | accepted | revoked | null) and invited_at.

create table if not exists public.customer_contacts (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete cascade,
  full_name text,
  email text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role text not null default 'key_user',
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists customer_contacts_email_uq on public.customer_contacts (customer_id, lower(email));

alter table public.customer_contacts enable row level security;
drop policy if exists customer_contacts_read on public.customer_contacts;
create policy customer_contacts_read on public.customer_contacts for select
  using (exists (select 1 from customers c where c.id = customer_id
                 and (public.is_staff() or public.is_partner_member(c.partner_id) or public.is_customer_member(c.id))));
drop policy if exists customer_contacts_write on public.customer_contacts;
create policy customer_contacts_write on public.customer_contacts for all
  using (exists (select 1 from customers c where c.id = customer_id and (public.is_staff() or public.is_partner_member(c.partner_id))))
  with check (exists (select 1 from customers c where c.id = customer_id and (public.is_staff() or public.is_partner_member(c.partner_id))));

-- Who may read / add the people of a customer: staff and partner members always; from a case (p_case), anyone who
-- can open that case of this customer (its consultants, key users, ...).
create or replace function public.customer_directory_ok(p_customer uuid, p_case uuid default null)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (
    exists (select 1 from customers c where c.id = p_customer
            and (public.is_staff() or public.is_partner_member(c.partner_id) or public.is_customer_member(c.id)))
    or (p_case is not null and public.user_can_access_case(p_case) and exists (
          select 1 from cases k left join projects p on p.id = k.project_id
           where k.id = p_case and coalesce(k.customer_id, p.customer_id) = p_customer)));
$$;

-- The customer of a case (its own, else its project's).
create or replace function public.case_customer_id(p_case uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(k.customer_id, p.customer_id) from cases k left join projects p on p.id = k.project_id
   where k.id = p_case and public.user_can_access_case(p_case);
$$;

create or replace function public.customer_directory(p_customer uuid, p_case uuid default null)
returns table (email text, full_name text, role text, user_id uuid, has_account boolean, has_access boolean,
               invite_status text, invited_at timestamptz, contact_id uuid, source text)
language sql stable security definer set search_path = public as $$
  with ok as (select public.customer_directory_ok(p_customer, p_case) as ok),
  c as (select * from customers where id = p_customer),
  raw as (
    select lower(trim(x.email)) as em, x.full_name, x.role, x.contact_id, x.src, x.prio from (
      select cc.email, cc.full_name, cc.role, cc.id as contact_id, 'contact'::text as src, 1 as prio
        from customer_contacts cc where cc.customer_id = p_customer
      union all
      select u.email, u.full_name, 'account_owner', null, 'owner', 0 from c join users u on u.id = c.client_user_id
      union all
      select u.email, u.full_name, m.role, null, 'member', 0 from customer_members m join users u on u.id = m.user_id where m.customer_id = p_customer
      union all
      select i.email, null, i.role, null, 'invite', 2 from customer_invites i where i.customer_id = p_customer
      union all
      select c.contact_email, c.contact_name, 'key_user', null, 'customer', 3 from c where coalesce(c.contact_email, '') like '%@%'
    ) x where coalesce(trim(x.email), '') <> ''
  ),
  ppl as (
    select em,
      (array_agg(nullif(trim(full_name), '') order by prio) filter (where nullif(trim(full_name), '') is not null))[1] as full_name,
      (array_agg(role order by prio))[1] as role,
      (array_agg(contact_id) filter (where contact_id is not null))[1] as contact_id,
      (array_agg(src order by prio))[1] as src
    from raw group by em
  ),
  inv as (
    select distinct on (lower(email)) lower(email) as em, status, created_at
      from customer_invites where customer_id = p_customer
     order by lower(email), (status = 'pending') desc, (status = 'accepted') desc, created_at desc
  )
  select p.em, coalesce(u.full_name, p.full_name), coalesce(m.role, p.role), u.id,
         u.id is not null,
         (m.user_id is not null or (u.id is not null and u.id = (select client_user_id from c))),
         i.status, i.created_at, p.contact_id, p.src
    from ppl p
    left join users u on lower(u.email) = p.em
    left join customer_members m on m.customer_id = p_customer and m.user_id = u.id
    left join inv i on i.em = p.em
   where (select ok from ok)
   order by coalesce(u.full_name, p.full_name, p.em);
$$;

-- Add (or complete the name of) people of a customer: from the customer screen or saved from a send.
-- people: [{ "name": "...", "email": "...", "role": "key_user" }]. Returns how many were added or updated.
create or replace function public.customer_contacts_save(p_customer uuid, p_people jsonb, p_case uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare r jsonb; v_email text; v_name text; v_role text; n integer := 0;
begin
  if not public.customer_directory_ok(p_customer, p_case) then raise exception 'Not allowed' using errcode = '42501'; end if;
  -- The customer's own users read the directory; adding people is for the consultant side.
  if p_case is null and not exists (select 1 from customers c where c.id = p_customer and (public.is_staff() or public.is_partner_member(c.partner_id))) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  for r in select * from jsonb_array_elements(coalesce(p_people, '[]'::jsonb)) loop
    v_email := lower(trim(coalesce(r->>'email', '')));
    v_name := nullif(trim(coalesce(r->>'name', '')), '');
    v_role := coalesce(nullif(r->>'role', ''), 'key_user');
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then continue; end if;
    -- Consultants / staff copied on a send are not people of the customer.
    if exists (select 1 from users u where lower(u.email) = v_email and coalesce(u.role, '') not in ('client', 'key_user', 'final_user')) then continue; end if;
    insert into customer_contacts (customer_id, full_name, email, role) values (p_customer, v_name, v_email, v_role)
    on conflict (customer_id, lower(email)) do update
      set full_name = coalesce(excluded.full_name, customer_contacts.full_name), updated_at = now()
      where excluded.full_name is not null and excluded.full_name is distinct from customer_contacts.full_name;
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;

revoke all on function public.customer_directory_ok(uuid, uuid) from public, anon;
revoke all on function public.case_customer_id(uuid) from public, anon;
revoke all on function public.customer_directory(uuid, uuid) from public, anon;
revoke all on function public.customer_contacts_save(uuid, jsonb, uuid) from public, anon;
grant execute on function public.customer_directory_ok(uuid, uuid) to authenticated;
grant execute on function public.case_customer_id(uuid) to authenticated;
grant execute on function public.customer_directory(uuid, uuid) to authenticated;
grant execute on function public.customer_contacts_save(uuid, jsonb, uuid) to authenticated;
grant select, insert, update, delete on public.customer_contacts to authenticated;

-- Backfill: the customer-side people already typed by hand in the sends (questions, technical reports) and in the
-- contacts of each case — not the platform's own consultants / staff.
insert into public.customer_contacts (customer_id, full_name, email, role)
select cust, max(n), e, 'key_user' from (
  select coalesce(k.customer_id, p.customer_id) cust, nullif(trim(x->>'name'), '') n, lower(trim(x->>'email')) e
    from spec_question_links l join cases k on k.id = l.case_id left join projects p on p.id = k.project_id, jsonb_array_elements(coalesce(l.recipients, '[]')) x
  union all
  select coalesce(k.customer_id, p.customer_id), nullif(trim(x->>'name'), ''), lower(trim(x->>'email'))
    from tech_test_reports t join cases k on k.id = t.case_id left join projects p on p.id = k.project_id, jsonb_array_elements(coalesce(t.recipients, '[]')) x
  union all
  select coalesce(k.customer_id, p.customer_id), nullif(trim(v.n), ''), lower(trim(v.e))
    from cases k left join projects p on p.id = k.project_id,
         lateral (values (k.external_client_name, k.external_client_email), (k.key_user_name, k.key_user_email)) v(n, e)
) r
where cust is not null and e ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
  and not exists (select 1 from users u where lower(u.email) = r.e and coalesce(u.role, '') not in ('client', 'key_user', 'final_user'))
group by cust, e
on conflict (customer_id, lower(email)) do nothing;
