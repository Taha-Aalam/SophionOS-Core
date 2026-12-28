-- Only run on a fresh, disposable database. Expose note_bench to PostgREST
-- on 127.0.0.1:56559, max_rows=1000, db-anon-role=note_bench_reader.
create schema note_bench;
set search_path = note_bench;
create role note_bench_reader nologin;
grant usage on schema note_bench to note_bench_reader;
create table notes (
  id uuid primary key, user_id text, status text, is_archived boolean,
  area_id uuid, project_id uuid, topic_id uuid, name text, slug text, content text,
  type text, favorite boolean, pin boolean, metadata jsonb, created_at timestamptz,
  updated_at timestamptz, expected text
);
create table goal_notes(note_id uuid references notes, goal_id uuid, primary key(goal_id, note_id));
create index on goal_notes(note_id);
create table task_notes(note_id uuid references notes, task_id uuid, primary key(task_id, note_id));
create index on task_notes(note_id);
create table note_projects(note_id uuid references notes, project_id uuid, primary key(note_id, project_id));
create table note_areas(note_id uuid references notes, area_id uuid, primary key(note_id, area_id));
grant select, insert, truncate on all tables in schema note_bench to note_bench_reader;
grant update(status) on notes to note_bench_reader;
alter table notes enable row level security;
create policy actor on notes using (user_id = 'actor');

create function seed(n integer, every_n integer, fanout integer) returns integer
language plpgsql security invoker set search_path = note_bench, pg_temp as $$
declare changed integer;
begin
  if n not between 1 and 1000 or every_n < 1 or fanout not between 1 and 16 then
    raise exception 'Unsupported benchmark fixture';
  end if;
  truncate notes, goal_notes, task_notes, note_projects, note_areas;
  insert into notes
    select md5(i::text)::uuid, 'actor',
      case when i % every_n <> 0 then desired
           when desired = 'inbox' then 'to_review' else 'inbox' end,
      false, case when i%9=4 then gen_random_uuid() end,
      case when i%9=5 then gen_random_uuid() end,
      case when i%9=6 then gen_random_uuid() end,
      'Planning notes '||i, 'planning-'||i, repeat('Project context. ', 120),
      'meeting', false, false, '{}', now(), now(), desired
    from (select i, case when i%9<7 then 'to_review' else 'inbox' end desired
          from generate_series(1,n) as i) f;
  get diagnostics changed = row_count;
  insert into goal_notes select md5(i::text)::uuid, gen_random_uuid() from generate_series(1,n) i, generate_series(1,fanout) j where i%9=0;
  insert into task_notes select md5(i::text)::uuid, gen_random_uuid() from generate_series(1,n) i, generate_series(1,fanout) j where i%9=1;
  insert into note_projects select md5(i::text)::uuid, gen_random_uuid() from generate_series(1,n) i, generate_series(1,fanout) j where i%9=2;
  insert into note_areas select md5(i::text)::uuid, gen_random_uuid() from generate_series(1,n) i, generate_series(1,fanout) j where i%9=3;
  return changed / every_n;
end $$;
