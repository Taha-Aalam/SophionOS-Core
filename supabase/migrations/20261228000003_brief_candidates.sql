create index brief_notifications_user on public.user_settings (user_id) where key = 'notifications';

-- One setting per (user_id, key). A scalar lookup avoids rebuilding the
-- full preferences hash table for each candidate page. Preserve JSON types
-- so the dispatcher can apply the existing invalid-timezone fallback.
create view public.brief_candidates with (security_invoker = true) as
select n.user_id, n.value as prefs,
  (select p.value -> 'timezone' from public.user_settings p
   where p.user_id = n.user_id and p.key = 'preferences') as timezone
from public.user_settings n
where n.key = 'notifications';
revoke all on public.brief_candidates from public, anon, authenticated;
grant select on public.brief_candidates to service_role;
