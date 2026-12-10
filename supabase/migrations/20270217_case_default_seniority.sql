-- Default expected seniority of new cases (System settings → Estimation). Any way of creating a case (platform form,
-- templates, imports, the runner, SQL) gets it when the case does not set one; it can be changed on the case.
insert into public.system_settings(key, value) values ('case_defaults', '{"expected_seniority":"senior"}')
on conflict (key) do nothing;

create or replace function public.cases_default_seniority()
returns trigger language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if new.expected_seniority is null then
    select value->>'expected_seniority' into v from system_settings where key = 'case_defaults';
    if v in ('junior', 'mid', 'senior', 'expert') then new.expected_seniority := v; end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_cases_default_seniority on public.cases;
create trigger trg_cases_default_seniority before insert on public.cases
  for each row execute function public.cases_default_seniority();
