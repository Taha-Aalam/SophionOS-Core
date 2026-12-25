-- Commitments retain their previous terms even when the next edit is unrelated.
alter table public.resources add column reason text check (length(reason) <= 1000);

create table public.task_revisions (
  id bigint generated always as identity primary key,
  task_id uuid not null references public.tasks on delete cascade,
  user_id text not null,
  api_key_id uuid,
  actor text not null,
  "before" jsonb not null,
  "after" jsonb not null,
  changed_at timestamptz not null default now()
);
create index task_revisions_task on public.task_revisions (task_id, id desc);
alter table public.task_revisions enable row level security;
revoke all on public.task_revisions from public, anon, authenticated;
grant select on public.task_revisions to authenticated, service_role;
create policy task_revisions_read on public.task_revisions for select to authenticated
  using ((select auth.jwt()->>'sub') = user_id);

create function public.record_task_revision() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  key_id uuid;
  actor_name text;
begin
  -- Only Core's service client can assert the identity of an API key.
  if current_setting('role', true) = 'service_role' then
    select id, coalesce(client_name, name) into key_id, actor_name
    from public.api_keys
    where user_id = new.user_id
      and id::text = (current_setting('request.headers', true)::jsonb ->> 'x-sophionos-actor');
    actor_name := coalesce(actor_name, 'service');
  end if;
  insert into public.task_revisions(task_id, user_id, api_key_id, actor, "before", "after")
  values (new.id, new.user_id, key_id, coalesce(actor_name, 'user'),
    jsonb_build_object('name', old.name, 'description', old.description, 'due_date', old.due_date, 'status', old.status),
    jsonb_build_object('name', new.name, 'description', new.description, 'due_date', new.due_date, 'status', new.status));
  return new;
end;
$$;
revoke all on function public.record_task_revision() from public, anon, authenticated;
create trigger task_revision after update on public.tasks for each row
  when ((old.name, old.description, old.due_date, old.status) is distinct from
        (new.name, new.description, new.due_date, new.status))
  execute function public.record_task_revision();

-- Each event is immutable. A draft edit advances the version and needs a fresh
-- decision. The first request's idempotency key becomes the work id.
create table public.task_work (
  user_id text not null,
  task_id uuid not null references public.tasks on delete cascade,
  work_id uuid not null,
  revision integer not null,
  idempotency_key uuid not null,
  api_key_id uuid,
  action text not null check (action in ('result','draft','approve','reject','sent')),
  payload jsonb not null,
  note_id uuid references public.notes on delete cascade,
  created_at timestamptz not null default now(),
  primary key (task_id, work_id, revision),
  unique (user_id, idempotency_key)
);
alter table public.task_work enable row level security;
revoke all on public.task_work from public, anon, authenticated;
grant select on public.task_work to authenticated;
grant select, insert on public.task_work to service_role;
create policy task_work_read on public.task_work for select to authenticated
  using ((select auth.jwt()->>'sub') = user_id);

create view public.current_task_work with (security_invoker = true) as
  select distinct on (task_id, work_id) * from public.task_work
  order by task_id, work_id, revision desc;
revoke all on public.current_task_work from public, anon;
grant select on public.current_task_work to authenticated, service_role;

-- Only the authorized Core route can append work. A retry cannot create a
-- second note/log, even if two clients submit the same operation concurrently.
create function public.record_task_work(p_user text, p_task uuid, p_actor uuid, p_input jsonb)
returns jsonb language plpgsql set search_path = public as $$
declare
  k uuid := (p_input->>'idempotency_key')::uuid;
  w uuid := coalesce((p_input->>'work_id')::uuid, k);
  rev integer := (p_input->>'expected_revision')::integer;
  op text := p_input->>'action';
  person uuid := (p_input->>'contact_id')::uuid;
  prior public.task_work;
  saved_note uuid;
  task_name text;
begin
  select name into task_name from public.tasks
    where user_id = p_user and id = p_task and not is_archived for update;
  if not found then raise sqlstate 'PT404' using message = 'Task unavailable'; end if;
  select * into prior from public.task_work where user_id = p_user and idempotency_key = k;
  if found then
    if prior.task_id <> p_task or prior.payload <> p_input then
      raise sqlstate 'PT409' using message = 'Idempotency key already used for different work';
    end if;
    return jsonb_build_object('work_id', w, 'revision', prior.revision, 'note_id', prior.note_id,
                              'action', op, 'replayed', true);
  end if;
  select * into prior from public.task_work where user_id = p_user and task_id = p_task
    and work_id = w order by revision desc limit 1;
  if rev <> coalesce(prior.revision, 0) or (rev = 0 and op not in ('draft','result'))
     or (rev > 0 and (op = 'result' or prior.action in ('sent','result'))) then
    raise sqlstate 'PT409' using message = 'Stale or closed work. Read the task context again.';
  end if;

  if op = 'result' then
    insert into public.notes(user_id, name, slug, content, status)
      values (p_user, left('Result — ' || task_name, 255), 'result-' || k, p_input->>'body', 'to_review')
      returning id into saved_note;
    insert into public.task_notes(task_id, note_id) values (p_task, saved_note);
  else
    perform 1 from public.contacts c join public.contact_tasks ct on ct.contact_id = c.id
      where c.id = person and c.user_id = p_user and ct.task_id = p_task and not c.archive for share;
    if not found then raise sqlstate 'PT404' using message = 'Linked contact unavailable'; end if;
    if op <> 'draft' and (
      prior.action <> (case when op = 'sent' then 'approve' else 'draft' end)
      or prior.payload->>'recipient' is distinct from p_input->>'recipient'
      or prior.payload->>'contact_id' is distinct from p_input->>'contact_id'
      or prior.payload->>'body' is distinct from p_input->>'body'
      or (op = 'approve' and p_input->'approved' is distinct from 'true'::jsonb)
      or (op = 'sent' and nullif(btrim(p_input->>'receipt'), '') is null)
    ) then
      raise sqlstate 'PT409' using message = 'The decision or delivery does not match the current draft';
    end if;
    if op = 'sent' then
      -- The existing contact_logs trigger also updates last_interaction_at.
      insert into public.contact_logs(user_id, contact_id, message)
        values (p_user, person, 'Sent for task ' || p_task || ': ' || (p_input->>'body'));
    end if;
  end if;
  insert into public.task_work(user_id, task_id, work_id, revision, idempotency_key, api_key_id, action, payload, note_id)
    values (p_user, p_task, w, rev + 1, k, p_actor, op, p_input, saved_note);
  return jsonb_build_object('work_id', w, 'revision', rev + 1, 'note_id', saved_note, 'action', op, 'replayed', false);
end;
$$;
revoke all on function public.record_task_work(text,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.record_task_work(text,uuid,uuid,jsonb) to service_role;
