-- Run with psql -X -v ON_ERROR_STOP=1 -f scripts/bench/note-cascade.sql
-- on a disposable migrated database before and after the index. Fixtures roll back.
begin;
create temp table fixture as
select 'bench_' || u as owner, gen_random_uuid() as task, gen_random_uuid() as note
from generate_series(1,1000) u;
insert into public.tasks(id,user_id,name)
select task,owner,'Plan next release' from fixture;
insert into public.notes(id,user_id,name,slug)
select note,owner,'Release plan','release-plan' from fixture;
insert into public.notes(user_id,name,slug)
select 'bench_1','Checklist '||n,'list-'||n from generate_series(1,49) n;

create function pg_temp.seed(lo int, hi int) returns void language sql as $$
  insert into public.task_work(user_id,task_id,work_id,revision,idempotency_key,action,payload,note_id)
  select owner,task,gen_random_uuid(),1,gen_random_uuid(),
    case when s%10=1 then 'result' else 'draft' end,
    jsonb_build_object('body',repeat('Review the release plan. ',8)),
    case when s%10=1 then note end
  from generate_series(lo,hi) s cross join fixture;
$$;

-- Repeat the same delete in subtransactions. Check the actual cascade and
-- that unrelated work survives, outside the measured statement.
create function pg_temp.measure(batch boolean, events int) returns void language plpgsql as $$
declare
  plan jsonb;
  times numeric[];
  target uuid := (select note from fixture where owner='bench_1');
begin
  for i in 0..5 loop
    begin
      execute 'explain (analyze, buffers, timing off, format json)
        delete from public.notes where user_id=''bench_1'' and ($1 or id=$2)'
        into plan using batch, target;
      if i > 0 then times := array_append(times,(plan->0->>'Execution Time')::numeric); end if;
      if (select count(*) from public.notes where user_id='bench_1') <> (case when batch then 0 else 49 end)
        or (select count(*) from public.task_work where user_id='bench_1') <> events*9/10
        or exists (select from public.task_work where user_id='bench_1' and note_id is not null)
        or (select count(*) from public.task_work where user_id='bench_2') <> events then
        raise exception 'Wrong cascade';
      end if;
      raise sqlstate 'ZX001';
    exception when sqlstate 'ZX001' then null;
    end;
  end loop;
  raise notice '% events per user, batch %, median % ms', events, batch,
    (select percentile_disc(0.5) within group(order by t) from unnest(times) t);
end $$;

select pg_temp.seed(1,10);
analyze public.task_work;
select pg_temp.measure(false,10);
select pg_temp.measure(true,10);
select pg_temp.seed(11,250);
analyze public.task_work;
select pg_temp.measure(false,250);
select pg_temp.measure(true,250);
explain (analyze, buffers, timing off) select pg_temp.seed(251,251);
rollback;
