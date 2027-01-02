-- Run with psql -X -v ON_ERROR_STOP=1 on a migrated disposable database.
begin;
set local plpgsql.check_asserts = on;
set local timezone = 'Pacific/Auckland';

insert into subscriptions(user_id,tier,status)
select 'bell_' || i,'pro','active' from generate_series(1,1010) i;
insert into subscriptions(user_id,tier,status) values
  ('bell_free','free','active'), ('bell_inactive','max','past_due'), ('bell_cancelled','lifetime','active');
insert into account_deletion_requests(clerk_user_id,scheduled_for,status)
select 'bell_' || i, now(), s from unnest(array['scheduled','processing','failed','completed','cancelled'])
  with ordinality as a(s,i);

set local role service_role;
do $$
declare
  tick timestamptz := '2027-03-28 23:00Z';
begin
  assert dispatch_interview_notifications(tick) = 1007;
  assert dispatch_interview_notifications(tick) = 0;
  assert dispatch_interview_notifications(tick + interval '24 hours') = 0;
  assert (select count(*) from notifications where starts_with(user_id,'bell_') and kind='interview_suggest') = 1007;
  assert (select count(*) from notification_deliveries
    where starts_with(user_id,'bell_') and channel='in_app' and status='sent' and local_date='2027-03-28') = 1007;
  assert not exists(select from notifications where user_id in ('bell_1','bell_2','bell_3','bell_4','bell_free','bell_inactive'));
  assert exists(select from notifications where user_id='bell_5');
end $$;

insert into interview_sessions(user_id,kind,updated_at,status) values
  ('bell_5','interview','2027-03-28 23:00Z','active'),
  ('bell_6','interview','2027-03-28 23:00Z','abandoned'),
  ('bell_free','interview','2027-03-28 23:00Z','active');
insert into interview_sessions(user_id,kind,status,completed_at,self_check,final_report)
select u, 'interview','complete','2026-12-01','{}','test'
from unnest(array['bell_7','bell_8','bell_9','bell_inactive','bell_4']) u;
insert into interview_sessions(user_id,kind,status,completed_at,self_check,final_report)
select u, 'consultation','complete','2027-01-04 23:00Z','{}','test'
from unnest(array['bell_8','bell_9','bell_inactive','bell_4']) u;
insert into interview_sessions(user_id,kind,updated_at) values ('bell_9','consultation','2027-03-28 23:00Z');

do $$
declare
  tick timestamptz := '2027-04-04 23:00Z';
begin
  assert dispatch_interview_notifications(tick - interval '1 second') = 0;
  assert dispatch_interview_notifications(tick) = 3;
  assert dispatch_interview_notifications(tick) = 0;
  assert exists(select from notifications where user_id='bell_8' and kind='consultation_ready');
  assert exists(select from notifications where user_id='bell_9' and kind='interview_resume_reminder'
    and session_kind='consultation');
  assert exists(select from notifications where user_id='bell_5' and kind='interview_resume_reminder'
    and session_kind='interview');
  update interview_sessions set updated_at=tick+interval '1 hour' where user_id='bell_5';
  update interview_sessions set status='abandoned' where user_id='bell_9' and status='active';
  assert dispatch_interview_notifications(tick + interval '168 hours') = 1; -- bell_9 ready
  assert dispatch_interview_notifications(tick + interval '169 hours') = 1; -- bell_5's new activity
  assert dispatch_interview_notifications(tick + interval '2160 hours') = 1; -- only current week
  assert (select count(*) from notifications where user_id='bell_5' and kind='interview_resume_reminder') = 3;
  assert (select count(*) from notifications where starts_with(user_id,'bell_') and kind='consultation_ready') = 2;

  insert into interview_sessions(user_id,kind,status,completed_at,self_check,final_report)
    values ('bell_8','consultation','complete',tick + interval '1 hour','{}','test');
  assert dispatch_interview_notifications(tick + interval '2161 hours') = 1;
  assert (select count(*) from notifications where user_id='bell_8' and kind='consultation_ready') = 2;
end $$;

reset role;
update subscriptions set status='past_due' where starts_with(user_id,'bell_');
-- Failure in the second write must roll back the terminal claim.
create function pg_temp.reject_notification() returns trigger language plpgsql as $$
begin raise exception 'simulated insert failure'; end $$;
create trigger test_reject before insert on notifications
  for each row execute function pg_temp.reject_notification();
insert into subscriptions(user_id,tier) values ('bell_retry','max');
do $$
begin
  begin
    perform dispatch_interview_notifications();
    assert false, 'insert should have failed';
  exception when raise_exception then
    assert sqlerrm = 'simulated insert failure';
  end;
  assert not exists(select from notification_deliveries where user_id='bell_retry');
end $$;
drop trigger test_reject on notifications;
select dispatch_interview_notifications();
insert into notification_deliveries(user_id,kind,status,local_date)
values ('bell_retry','morning_briefing','sent',current_date);
do $$
begin
  begin
    insert into notification_deliveries(user_id,kind,status,local_date)
      values ('bell_retry','morning_briefing','sent',current_date);
    assert false, 'email duplicate';
  exception when unique_violation then null;
  end;
  assert not has_function_privilege('authenticated','dispatch_interview_notifications(timestamptz)','execute');
  assert not has_function_privilege('anon','dispatch_interview_notifications(timestamptz)','execute');
  assert not has_column_privilege('authenticated','notifications','kind','update');
  assert not has_table_privilege('authenticated','notifications','insert');
end $$;

set local role authenticated;
set local request.jwt.claims = '{"sub":"bell_retry"}';
do $$
declare first_read timestamptz;
begin
  assert (select count(*) from notifications) = 1;
  assert (select count(*) from visible_notifications) = 1;
  update notifications set read_at='2000-01-01' returning read_at into first_read;
  assert first_read >= now();
  update notifications set read_at=null;
  assert (select read_at from notifications) = first_read;
  update notifications set dismissed_at=now();
  assert not exists(select from visible_notifications);
  update notifications set dismissed_at=null;
  assert not exists(select from visible_notifications);
  update notifications set dismissed_at=now() where user_id='bell_5';
  assert not found;
end $$;
reset role;
do $$
begin
  assert dispatch_interview_notifications() = 0;
  assert (select count(*) from notifications where user_id='bell_retry') = 1;
  insert into account_deletion_requests(clerk_user_id,scheduled_for,status) values ('bell_retry',now(),'completed');
  delete from notifications where user_id='bell_retry';
  delete from notification_deliveries where user_id='bell_retry';
  assert dispatch_interview_notifications() = 0;
end $$;

update subscriptions set status='active' where user_id='bell_5';
set local role authenticated;
set local request.jwt.claims = '{"sub":"bell_5"}';
do $$ begin
  assert not exists(select from visible_notifications where kind='interview_suggest');
end $$;
reset role;
-- Live visibility must track activity between daily dispatches.
update subscriptions set status='active' where user_id='bell_10';
update subscriptions set status='past_due' where user_id='bell_5';
insert into subscriptions(user_id,tier) values ('bell_live','max');
insert into interview_sessions(user_id,kind,updated_at) values ('bell_live','interview',now()-interval '336 hours');
set local request.jwt.claims = '{"sub":"bell_live"}';
select dispatch_interview_notifications(now()-interval '168 hours');
select dispatch_interview_notifications();
set local role authenticated;
do $$ begin
  assert (select count(*) from visible_notifications where kind='interview_resume_reminder') = 1;
  update notifications set dismissed_at=now() where id in (select id from visible_notifications);
  assert not exists(select from visible_notifications);
end $$;
reset role;
update interview_sessions set updated_at=now() where user_id='bell_live';
set local role authenticated;
do $$ begin
  assert not exists(select from visible_notifications);
end $$;
reset role;
insert into interview_sessions(user_id,kind,status,completed_at,self_check,final_report)
  values ('bell_10','interview','complete',now()-interval '300 days','{}','test'),
         ('bell_10','consultation','complete',now()-interval '100 days','{}','test');
select dispatch_interview_notifications();
set local request.jwt.claims = '{"sub":"bell_10"}';
set local role authenticated;
do $$ begin
  assert (select kind from visible_notifications) = 'consultation_ready';
end $$;
reset role;
insert into interview_sessions(user_id,kind) values ('bell_10','consultation');
set local role authenticated;
do $$ begin
  assert not exists(select from visible_notifications);
end $$;
reset role;
update interview_sessions set status='abandoned' where user_id='bell_10' and status='active';
set local role authenticated;
do $$ begin
  assert not exists(select from visible_notifications);
end $$;
rollback;
