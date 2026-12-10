-- Platform actions of people per case (for the admin Real time view): each action is worth an
-- estimated number of consultant minutes (system_settings.effort_tracking.action_minutes).
drop function if exists public.effort_actions(timestamptz, timestamptz);
create function public.effort_actions(p_from timestamptz, p_to timestamptz)
returns table(case_id uuid, user_id uuid, at timestamptz, action text, ref text)
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(get_my_role(), '') <> 'admin' then raise exception 'admin only'; end if;
  return query
  select a.entity_id::uuid, a.user_id, a.created_at, a.event_type, 'audit_logs:'||a.id
    from audit_logs a where a.entity_type = 'case' and a.entity_id ~ '^[0-9a-f-]{36}$' and a.created_at between p_from and p_to
  union all select t.case_id, t.consultant_id, t.created_at, 'time_entry.created', 'time_entries:'||t.id from time_entries t where t.created_at between p_from and p_to
  union all select c.case_id, c.author_id, c.created_at, 'comment.created', 'case_comments:'||c.id from case_comments c where c.created_at between p_from and p_to
  union all select d.case_id, d.uploaded_by, d.created_at, 'document.uploaded', 'case_documents:'||d.id from case_documents d where d.created_at between p_from and p_to
  union all select f.case_id, f.user_id, f.created_at, 'file.uploaded', 'case_files:'||f.id from case_files f where f.created_at between p_from and p_to
  union all select m.case_id, null::uuid, m.created_at, 'milestone.created', 'case_milestones:'||m.id from case_milestones m where m.created_at between p_from and p_to
  union all select r.case_id, r.created_by, r.created_at, 'transport.created', 'case_transport_requests:'||r.id from case_transport_requests r where r.created_at between p_from and p_to
  union all select e.case_id, e.created_by, e.created_at, 'expense.created', 'case_expenses:'||e.id from case_expenses e where e.created_at between p_from and p_to
  union all select x.case_id, x.created_by, x.created_at, 'test_report.created', 'tech_test_reports:'||x.id from tech_test_reports x where x.created_at between p_from and p_to;
end $$;
revoke all on function public.effort_actions(timestamptz, timestamptz) from public, anon;
grant execute on function public.effort_actions(timestamptz, timestamptz) to authenticated;

update public.system_settings set value = value || jsonb_build_object(
  'action_minutes', jsonb_build_object(
    'case.created', 20, 'case.status_changed', 2, 'case.reopened', 5,
    'spec.generated', 2, 'spec.submitted', 5, 'spec.approved', 15, 'spec.signed_off', 10, 'spec.reopened', 5, 'spec.asbuilt_generated', 5,
    'devplan.confirmed', 10, 'time_entry.created', 3, 'comment.created', 3, 'document.uploaded', 3, 'file.uploaded', 3,
    'milestone.created', 3, 'case.service_commitment', 5, 'transport.created', 5, 'expense.created', 5, 'test_report.created', 10),
  'exclude_users', '["afb1db2c-7d00-488c-84fe-6f49778463d5"]'::jsonb)
where key = 'effort_tracking' and not (value ? 'action_minutes');

-- The 15 TM-001 time entries loaded in bulk by SQL on 2026-12-10 are not screen actions.
update public.system_settings set value = value || jsonb_build_object('exclude_refs',
  (select jsonb_agg('time_entries:'||id) from public.time_entries where case_id='e3f44c8d-87e3-48b7-9aa5-a488dcad5241' and created_at = '2026-12-10 13:08:39.142802+00'))
where key='effort_tracking';
-- Also the 13 TM-001 time entries loaded in bulk on 2026-12-08.
update public.system_settings set value = jsonb_set(value, '{exclude_refs}', coalesce(value->'exclude_refs','[]'::jsonb) ||
  (select jsonb_agg('time_entries:'||id) from public.time_entries where case_id='e3f44c8d-87e3-48b7-9aa5-a488dcad5241'
     and created_at in ('2026-12-08 15:15:15.172227+00','2026-12-08 16:53:06.196272+00')))
where key='effort_tracking';
