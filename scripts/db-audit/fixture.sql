-- Fixture only. Use an empty disposable migrated cluster.
begin;
set local session_replication_role=replica;
insert into subscriptions(user_id) select 'u'||i from generate_series(1,10000) i;
insert into api_keys(user_id,name,key_hash) select 'u'||i,'example',repeat(md5(i::text),2) from generate_series(1,10000) i;
insert into user_settings(user_id,key,value)
 select 'u'||i,k,case k when 'preferences' then '{"timezone":"Europe/Paris","theme":"system","language":"en"}'::jsonb
 when 'notifications' then '{"morning_briefing_enabled":true,"morning_briefing_hour":8}'::jsonb else '{}'::jsonb end
 from generate_series(1,10000) i cross join unnest(array['preferences','onboarding','notifications','note_defaults']) k
 where k <> 'notifications' or i%5=1;
insert into topics(id,user_id,name)
 select md5('topic'||u||':'||i)::uuid,'u'||u,'Topic '||i from generate_series(1,100) u,generate_series(1,20) i;
insert into notes(user_id,topic_id,name,is_archived,content,metadata,created_at)
 select 'u'||u,md5('topic'||u||':'||(1+i%20))::uuid,'Research '||i,i%13=0,
 repeat('Research entry. ',30),case when i%10=0 then jsonb_build_object('workspace',jsonb_build_object('kind',case when i%50=0 then 'decision' else 'handoff' end,'request',i,'actor','user','fingerprint',repeat('a',64))) else '{}' end,
 now()-i*interval '1 min' from generate_series(1,100) u, lateral generate_series(1,case when u=1 then 3000 else 300 end) i;
insert into resources(user_id,topic_id,name,is_archived)
 select 'u'||u,md5('topic'||u||':'||(1+i%20))::uuid,'Reference '||i,i%11=0 from generate_series(1,100) u, lateral generate_series(1,case when u=1 then 1500 else 150 end) i;
insert into areas(id,name,slug,user_id) values(md5('area')::uuid,'One','one','u1');
insert into topic_areas select id,md5('area')::uuid from topics where user_id='u1';
insert into tasks(id,name,user_id) select md5('task'||i)::uuid,'Task','u'||i from generate_series(1,1000) i;
insert into task_work(user_id,task_id,work_id,revision,idempotency_key,action,payload)
 select 'u'||u,md5('task'||u)::uuid,md5('work'||i)::uuid,1,md5('work'||i)::uuid,
 case when i%5=0 then 'draft' else 'result' end,
 case when i%5=0 then jsonb_build_object('body',repeat('message ',40),'recipient','Team')
 else jsonb_build_object('content',repeat('Test result. ',300),'action','result') end
 from generate_series(1,1000) u,lateral generate_series(1,case when u=1 then 100 else 10 end) i;
insert into provider_credentials(user_id,provider,encrypted_secret) values ('u1','openrouter',repeat('x',160));
commit;
analyze;

begin;
set local session_replication_role=replica;
insert into projects(id,user_id,name) values(md5('project')::uuid,'u1','Example');
insert into goals(id,user_id,name,slug,term) select md5('goal'||i)::uuid,'u1','Goal '||i,'goal-'||i,'short' from generate_series(1,3) i;
insert into goal_projects(goal_id,project_id) select id,md5('project')::uuid from goals where user_id='u1';
insert into project_areas(project_id,area_id) values(md5('project')::uuid,md5('area')::uuid);
insert into tasks(id,user_id,name,description,due_date,is_focused,is_completed,created_at)
select md5('today'||i)::uuid,'u1','Item '||i,repeat('Task details. ',30),
 case when i%5=0 then date '2026-12-27'+(i%31-6) end,i%37=0,i%3=0,now()-i*interval '1 day' from generate_series(1,199) i;
insert into task_projects(task_id,project_id) select id,md5('project')::uuid from tasks where user_id='u1';
insert into task_areas(task_id,area_id) select id,md5('area')::uuid from tasks where user_id='u1';
insert into goal_tasks(task_id,goal_id) select id,md5('goal1')::uuid from tasks where user_id='u1';
insert into contacts(user_id,name,follow_up_interval_days,notes) select 'u1','Person '||i,case when i%10=0 then 7 end,repeat('notes ',80) from generate_series(1,150) i;
insert into contact_areas(contact_id,area_id) select id,md5('area')::uuid from contacts;
update task_work set payload=(payload-'content')||jsonb_build_object('body',payload->'content') where action='result';
commit;
analyze;
