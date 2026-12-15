-- Supabase Performance Advisor: "Auth RLS Initialization Plan" (2026-12-15).
--
-- Policies that call auth.uid() / auth.jwt() / auth.role() directly are
-- re-evaluated for every row. Wrapping the call as (select auth.uid())
-- lets Postgres evaluate it once per query. Same result, same access —
-- only the plan changes. ALTER POLICY edits each policy in place, so there
-- is no window where a table is unprotected.
--
-- Already-wrapped calls (deparsed as "( SELECT auth.uid() AS uid)") are
-- left alone, so this is safe to run more than once.

do $$
declare
  p record;
  pat constant text := '(?<!SELECT )auth\.(uid|jwt|role)\(\)';
  rep constant text := '(select auth.\1())';
  stmt text;
begin
  for p in
    select schemaname, tablename, policyname, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and (coalesce(qual, '') ~ pat or coalesce(with_check, '') ~ pat)
  loop
    stmt := format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    if p.qual is not null then
      stmt := stmt || ' using (' || regexp_replace(p.qual, pat, rep, 'g') || ')';
    end if;
    if p.with_check is not null then
      stmt := stmt || ' with check (' || regexp_replace(p.with_check, pat, rep, 'g') || ')';
    end if;
    execute stmt;
  end loop;
end $$;

-- Should return 0 rows.
select tablename, policyname
from pg_policies
where schemaname = 'public'
  and (coalesce(qual, '') ~ '(?<!SELECT )auth\.(uid|jwt|role)\(\)'
    or coalesce(with_check, '') ~ '(?<!SELECT )auth\.(uid|jwt|role)\(\)');
