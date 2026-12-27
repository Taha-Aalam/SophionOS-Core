-- Run with psql -X -v ON_ERROR_STOP=1 -f scripts/bench/workspace-history.sql
-- on a disposable, migrated database before and after applying the index.
begin;
create temp table fixture as
select 'bench_' || u as owner, gen_random_uuid() as task, slot
from generate_series(1,1000) u cross join generate_series(1,10) slot;

insert into public.tasks(id,user_id,name)
select task, owner, 'Plan next release' from fixture;

create function pg_temp.seed(first_event int, last_event int) returns void language sql as $$
  insert into public.task_revisions(user_id,task_id,actor,"before","after",changed_at)
  select owner, task, 'user',
    jsonb_build_object('name','Plan next release','status','in_progress','description',repeat('Check deliverables. ',6)),
    jsonb_build_object('name','Plan next release','status','done','description',repeat('Check deliverables. ',6)),
    now() - (s/2)*interval '1 hour'
  from generate_series(first_event,last_event) s
  join fixture on slot = (s-1)%10 + 1 order by s, owner;
$$;

-- Use the service's projection and pagination, including ties at page boundaries.
create function pg_temp.measure(since_days int, skip int, expected int) returns void language plpgsql as $$
declare
  plan jsonb;
  times numeric[];
  ids bigint[];
begin
  for i in 0..9 loop
    execute $sql$explain (analyze, buffers, timing off, format json)
      select task_id,"before","after",changed_at,actor,api_key_id
      from public.task_revisions
      where user_id='bench_1' and changed_at >= now() - $1 * interval '1 day'
      order by changed_at desc, id limit 100 offset $2$sql$
    into plan using since_days, skip;
    if i > 0 then times := array_append(times,(plan->0->>'Execution Time')::numeric); end if;
  end loop;

  select array(select id from public.task_revisions
    where user_id='bench_1' and changed_at >= now() - since_days * interval '1 day'
    order by changed_at desc, id limit 100 offset skip) into ids;
  -- The seed inserts newest first. Within each timestamp, the next
  -- revision must have a larger id even if other tenants interleave.
  if cardinality(ids) <> expected or exists (
    select from (
      select r.id, r.changed_at,
        lag(r.id) over w as prev_id, lag(r.changed_at) over w as prev_time
      from unnest(ids) with ordinality as page(id, pos)
      join public.task_revisions r on r.id=page.id
      window w as (order by page.pos)
    ) checked
    where changed_at > prev_time or (changed_at = prev_time and id <= prev_id)
  ) then
    raise exception 'Unexpected page or tie order';
  end if;
  raise notice 'offset %, rows %, median % ms, blocks %', skip,expected,
    (select percentile_disc(0.5) within group(order by t) from unnest(times) t),
    (plan#>>'{0,Plan,Shared Hit Blocks}')::int + (plan#>>'{0,Plan,Shared Read Blocks}')::int;
end $$;

select pg_temp.seed(1,10);
analyze public.task_revisions;
set local role service_role;
select pg_temp.measure(1,0,10);
reset role;
select pg_temp.seed(11,250);
analyze public.task_revisions;
set local role service_role;
select pg_temp.measure(1,0,49);
select pg_temp.measure(30,200,50);
reset role;
explain (analyze, buffers, timing off) select pg_temp.seed(251,251);
rollback;
