-- Run with psql -X -v ON_ERROR_STOP=1 on a migrated local Supabase stack.
begin;
set local plpgsql.check_asserts = on;
insert into subscriptions(user_id,tier,status) values ('interview_test_alice','pro','active'), ('interview_test_bob','pro','active');
set local role service_role;
do $$
declare
  u text := 'interview_test_alice';
  result jsonb;
  start_input jsonb := '{"kind":"consultation"}';
  sid uuid;
  turn jsonb := '{"q":"When?","a":null,"dimension":"past_patterns"}';
begin
  insert into account_deletion_requests(clerk_user_id,scheduled_for,status)
    values (u,now()+interval '1 day','scheduled');
  assert mutate_interview_session(u,'start',null,'{"kind":"interview"}')#>>'{error,code}' = 'ACCOUNT_DELETION_SCHEDULED';
  delete from account_deletion_requests where clerk_user_id=u;
  result := mutate_interview_session(u,'start',null,'{"kind":"interview"}');
  sid := (result->>'id')::uuid;
  assert mutate_interview_session(u,'finalize',sid,'{"expected_turn_count":0}')#>>'{error,code}' = 'COVERAGE_MISMATCH';
  assert mutate_interview_session('interview_test_bob','turn',sid,turn)#>>'{error,code}' = 'NOT_FOUND';
  for i in 0..56 loop
    result := mutate_interview_session(u,'turn',sid,turn || jsonb_build_object('expected_turn_count',i));
    assert (result->>'turn_count')::int = i+1;
  end loop;
  assert mutate_interview_session(u,'turn',sid,turn || '{"expected_turn_count":57}')#>>'{error,code}' = 'TURN_LIMIT';
  for i in 57..63 loop
    result := mutate_interview_session(u,'turn',sid,turn || jsonb_build_object('expected_turn_count',i,'dimension','topic'||i));
    if i = 63 then assert result#>>'{error,code}' = 'TURN_LIMIT'; end if;
  end loop;
  result := mutate_interview_session(u,'turn',sid,turn || '{"expected_turn_count":63,"dimension":"topic63","a":"Today"}');
  assert result->>'turn_count' = '64';
  assert mutate_interview_session(u,'abandon',sid,'{"expected_turn_count":64,"confirmed":true}')->>'status' = 'abandoned';

  insert into interview_sessions(user_id,kind,status,self_check,final_report,completed_at)
    values (u,'interview','complete','{}','report',now()-interval '100 days'),
           (u,'consultation','complete','{}','consult',now()-interval '2160 hours'+interval '1 second');
  begin
    insert into interview_sessions(user_id,kind,status,self_check,final_report,completed_at)
      values (u,'interview','complete','{}','duplicate',now());
    raise exception 'second interview allowed';
  exception when unique_violation then null;
  end;
  result := mutate_interview_session(u,'start',null,start_input);
  assert result#>>'{error,code}' = 'CONSULT_RATE_LIMITED';
  assert (result#>>'{error,next_available_at}')::timestamptz = now()+interval '1 second';
  for i in 0..1 loop
    update interview_sessions set completed_at = now()-interval '2160 hours'-i*interval '1 second'
      where user_id=u and kind='consultation' and status='complete';
    result := mutate_interview_session(u,'start',null,start_input);
    assert result->>'resumed' = 'false';
    perform mutate_interview_session(u,'abandon',(result->>'id')::uuid,'{"expected_turn_count":0,"confirmed":true}');
  end loop;
end $$;
set local role authenticated;
set local request.jwt.claims = '{"sub":"interview_test_alice","role":"authenticated"}';
do $$ begin
  assert exists(select from interview_sessions where user_id='interview_test_alice');
  assert not has_function_privilege(current_user,'mutate_interview_session(text,text,uuid,jsonb)','execute');
  assert not has_table_privilege(current_user,'interview_sessions','insert,update,delete');
end $$;
set local request.jwt.claims = '{"sub":"interview_test_bob","role":"authenticated"}';
do $$ begin
  assert not exists(select from interview_sessions);
end $$;
set local role anon;
do $$ begin
  assert not has_function_privilege(current_user,'mutate_interview_session(text,text,uuid,jsonb)','execute');
  assert not has_table_privilege(current_user,'interview_sessions','select,insert,update,delete');
end $$;
rollback;
