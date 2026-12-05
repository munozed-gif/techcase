-- Enqueue with options (Project → Cases → Analyze cases). Only "reopen_spec" is accepted, and only admins may ask for
-- it (the same rule as the "Reopen spec (new version)" button).
create or replace function public.analysis_jobs_enqueue_with(p_cases uuid[], p_options jsonb default '{}'::jsonb)
returns setof public.analysis_jobs language plpgsql security definer set search_path = public as $$
declare
  v_reopen boolean := coalesce((p_options->>'reopen_spec')::boolean, false);
  r public.analysis_jobs;
  r2 public.analysis_jobs;
begin
  if v_reopen and coalesce(get_my_role()::text, '') <> 'admin' then
    raise exception 'Only admins can reopen approved specs';
  end if;
  for r in select * from public.analysis_jobs_enqueue(p_cases, 'platform') loop
    update analysis_jobs set options = jsonb_build_object('reopen_spec', v_reopen) where id = r.id returning * into r2;
    return next r2;
  end loop;
end $$;
revoke all on function public.analysis_jobs_enqueue_with(uuid[], jsonb) from public, anon;
grant execute on function public.analysis_jobs_enqueue_with(uuid[], jsonb) to authenticated;
