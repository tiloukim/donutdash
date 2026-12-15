-- ============================================================
-- Supabase advisor follow-ups (2026-12-15). Run in Supabase SQL editor.
--
-- 1. "Function Search Path Mutable": pin search_path on our own functions
--    (extension-owned functions skipped).
-- 2. "Anonymous Sign-Ins Allowed": anonymous sign-in is intentional (guest
--    checkout, surprise-box claim), so guests carry the `authenticated`
--    role. Owner-scoped policies (auth.uid() = ...) are fine for them; the
--    final query lists the ones that are NOT scoped to the caller, which
--    are the only ones a guest session could abuse. Review that list.
-- ============================================================

do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind = 'f'
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
  loop
    execute format('alter function %s set search_path = public, extensions', f.sig);
  end loop;
end $$;

-- Policies a guest (anonymous) session could use that don't check who the caller is.
select tablename, policyname, cmd, roles::text, qual, with_check
from pg_policies
where schemaname = 'public'
  and (roles && array['authenticated', 'public']::name[])
  and coalesce(qual, '') !~ 'auth\.(uid|jwt)\(\)'
  and coalesce(with_check, '') !~ 'auth\.(uid|jwt)\(\)'
order by tablename, cmd;
