-- Recipients of a send from a case or a project: only the customer's people assigned to that project
-- (customer_project_access), plus the customer's admins (they see every project). A project with nobody assigned
-- still offers the whole directory. Without a case or a project (customer screen, proposals) nothing changes.
drop function if exists public.customer_directory(uuid, uuid);
create or replace function public.customer_directory(p_customer uuid, p_case uuid default null, p_project uuid default null)
returns table (email text, full_name text, role text, user_id uuid, has_account boolean, has_access boolean,
               invite_status text, invited_at timestamptz, contact_id uuid, source text)
language sql stable security definer set search_path = public as $$
  with ok as (select public.customer_directory_ok(p_customer, p_case) as ok),
  c as (select * from customers where id = p_customer),
  prj as (select coalesce(p_project, (select k.project_id from cases k where k.id = p_case)) as id),
  acc as (select lower(trim(a.email)) as em from customer_project_access a, prj
           where a.project_id = prj.id and a.customer_id = p_customer),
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
     and (not exists (select 1 from acc)
          or p.em in (select em from acc)
          or (u.id is not null and public._customer_admin(p_customer, u.id)))
   order by coalesce(u.full_name, p.full_name, p.em);
$$;
revoke all on function public.customer_directory(uuid, uuid, uuid) from public, anon;
grant execute on function public.customer_directory(uuid, uuid, uuid) to authenticated;
