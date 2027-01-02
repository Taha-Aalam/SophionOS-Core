-- Keep email's allowed kinds and daily terminal index intact.
alter table public.notification_deliveries
  add column event_key text,
  drop constraint notification_deliveries_channel_check,
  drop constraint notification_deliveries_kind_check,
  add constraint notification_delivery_kind check (
    (channel = 'email' and kind in ('morning_briefing','evening_review','weekly_digest'))
    or (channel = 'in_app' and kind in ('interview_suggest','interview_resume_reminder','consultation_ready')
        and event_key is not null)
  );
create unique index notification_terminal_event on public.notification_deliveries(user_id, kind, event_key)
  where channel = 'in_app' and status in ('sent','skipped');

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  kind text not null,
  session_kind text not null check (session_kind in ('interview','consultation')),
  event_key text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  dismissed_at timestamptz,
  unique(user_id, kind, event_key),
  check ((kind = 'interview_suggest' and session_kind = 'interview')
      or (kind = 'consultation_ready' and session_kind = 'consultation')
      or kind = 'interview_resume_reminder')
);
create index notification_inbox on public.notifications(user_id, (read_at is null) desc, created_at desc, id desc)
  where dismissed_at is null;
alter table public.notifications enable row level security;
revoke all on public.notifications from public, anon, authenticated;
grant select, update(read_at, dismissed_at) on public.notifications to authenticated;
grant all on public.notifications to service_role;
create policy notification_owner_read on public.notifications for select to authenticated
  using (user_id = (select auth.jwt()->>'sub'));
create policy notification_owner_update on public.notifications for update to authenticated
  using (user_id = (select auth.jwt()->>'sub')) with check (user_id = (select auth.jwt()->>'sub'));

-- The same candidate query powers delivery and the live dashboard filter.
create function public.interview_notification_events(p_now timestamptz, p_user text)
returns table(user_id text, kind text, session_kind text, event_key text)
language sql stable security invoker set search_path = public, pg_temp as $$
  with eligible as (
    select s.user_id from subscriptions s
    where (p_user is null or s.user_id = p_user)
      and s.status = 'active' and s.tier in ('pro','lifetime','max')
      and not exists (select from account_deletion_requests d
        where d.clerk_user_id = s.user_id and d.status <> 'cancelled')
  )
  select e.user_id, 'interview_suggest', 'interview', 'lifetime'
    from eligible e where not exists (select from interview_sessions s
      where s.user_id = e.user_id and s.kind = 'interview')
  union all
  select e.user_id, 'interview_resume_reminder', s.kind,
    s.id::text || ':' || extract(epoch from s.updated_at)::text || ':week:' ||
    floor(extract(epoch from p_now - s.updated_at) / 604800)::text
    from eligible e join interview_sessions s using (user_id)
    where s.status = 'active' and s.updated_at + interval '168 hours' <= p_now
  union all
  select e.user_id, 'consultation_ready', 'consultation', last_consult.id::text
    from eligible e
    join lateral (
      select s.id, s.completed_at from interview_sessions s
      where s.user_id = e.user_id and s.kind = 'consultation' and s.status = 'complete'
      order by s.completed_at desc, s.id desc limit 1
    ) last_consult on last_consult.completed_at + interval '2160 hours' <= p_now
    where exists (select from interview_sessions s where s.user_id = e.user_id
                    and s.kind = 'interview' and s.status = 'complete')
      and not exists (select from interview_sessions s where s.user_id = e.user_id
                    and s.kind = 'consultation' and s.status = 'active')
$$;

create function public.dispatch_interview_notifications(p_now timestamptz default now())
returns integer language sql security invoker set search_path = public, pg_temp as $$
  with candidates as (
    select * from interview_notification_events(p_now, null)
  ), claimed as (
    insert into notification_deliveries(user_id, kind, event_key, channel, status, local_date, created_at)
      select user_id, kind, event_key, 'in_app', 'sent', (p_now at time zone 'UTC')::date, p_now
      from candidates order by user_id, kind, event_key
      on conflict do nothing returning user_id, kind, event_key
  ), inserted as (
    insert into notifications(user_id, kind, session_kind, event_key, created_at)
      select user_id, kind, session_kind, event_key, p_now
      from claimed join candidates using (user_id, kind, event_key)
      returning id
  )
  select count(*)::int from inserted
$$;
revoke all on function public.dispatch_interview_notifications(timestamptz) from public, anon, authenticated;
grant execute on function public.dispatch_interview_notifications(timestamptz) to service_role;

-- Even direct JWT updates can only set these timestamps once, using database time.
create function public.stamp_notification() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.read_at is distinct from old.read_at then
    new.read_at := coalesce(old.read_at, statement_timestamp());
  end if;
  if new.dismissed_at is distinct from old.dismissed_at then
    new.dismissed_at := coalesce(old.dismissed_at, statement_timestamp());
  end if;
  return new;
end $$;
create trigger stamp_notification before update on public.notifications
  for each row execute function public.stamp_notification();

revoke all on function public.interview_notification_events(timestamptz,text) from public, anon;
grant execute on function public.interview_notification_events(timestamptz,text) to authenticated, service_role;

-- Keep the most recent weekly reminder until the next actual delivery.
-- Rank before filtering dismissals so a dismissed item never reveals an older one.
create view public.visible_notifications with (security_invoker = true) as
select n.user_id, n.id, n.kind, n.session_kind, n.created_at, n.read_at, n.read_at is null as unread
from public.interview_notification_events(now(), (select auth.jwt()->>'sub')) e
cross join lateral (
  select * from public.notifications r
  where r.user_id = e.user_id and r.kind = e.kind and r.session_kind = e.session_kind
    and split_part(r.event_key, ':week:', 1) = split_part(e.event_key, ':week:', 1)
  order by r.created_at desc, r.id desc limit 1
) n
where n.dismissed_at is null
  and (n.kind <> 'consultation_ready' or not exists (
    select from public.interview_sessions s where s.user_id = n.user_id
      and s.kind = 'consultation' and s.created_at >= n.created_at and s.id::text <> n.event_key
  ));
revoke all on public.visible_notifications from public, anon, authenticated;
grant select on public.visible_notifications to authenticated;
