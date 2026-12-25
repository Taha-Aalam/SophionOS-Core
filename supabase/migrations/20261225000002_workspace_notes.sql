-- Workspace records are ordinary notes. Keep the note and all its links in
-- one transaction, including the check for concurrent answers and edits.
create unique index workspace_request on public.notes(user_id, (metadata->'workspace'->>'request'))
  where metadata ? 'workspace';
create unique index workspace_successor on public.notes(user_id, (metadata->'workspace'->>'previous'))
  where metadata->'workspace' ? 'previous';
create unique index workspace_living_note on public.notes(user_id, (metadata->'workspace'->>'slot'))
  where metadata->'workspace' ? 'slot' and not is_archived;

create function public.save_workspace_note(p_user text, p_actor uuid, p_input jsonb, p_content text)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  kind text := p_input->>'kind';
  task uuid := (p_input->>'task_id')::uuid;
  project uuid := (p_input->>'project_id')::uuid;
  area uuid := (p_input->>'area_id')::uuid;
  previous uuid := coalesce(p_input->>'supersedes_id',p_input->>'resolves_id')::uuid;
  request_key text := p_input->>'idempotency_key';
  fingerprint text := encode(sha256(convert_to(p_input::text, 'UTF8')), 'hex');
  projects uuid[];
  task_name text;
  actor text;
  slot text;
  info jsonb;
  prior jsonb;
  label text := initcap(replace(kind, '_', ' '));
  title text := p_input->>'title';
  saved notes%rowtype;
begin
  select * into saved from notes where user_id = p_user and metadata ? 'workspace'
    and metadata->'workspace'->>'request' = request_key;
  if found then
    if saved.metadata->'workspace'->>'fingerprint' is distinct from fingerprint or saved.is_archived then
      raise sqlstate 'PT409' using message = 'Request key already used';
    end if;
    return jsonb_build_object('id',saved.id,'replayed',true,'updated_at',saved.updated_at);
  end if;

  if task is not null then
    select name into task_name from tasks where id = task and user_id = p_user and not is_archived for update;
    if not found then raise sqlstate 'PT404' using message = 'Task not found'; end if;
    select array_agg(id) into projects from projects p where p.user_id = p_user and not p.is_archived
      and (p.id = (select project_id from tasks where id = task)
        or p.id in (select project_id from task_projects where task_id = task));
    if project is not null and not coalesce(project = any(projects), false) then
      raise sqlstate 'PT409' using message = 'Select a project linked to this task';
    elsif project is null and cardinality(projects) > 1 then
      raise sqlstate 'PT409' using message = 'Multiple projects. Specify project_id';
    end if;
    project := coalesce(project, projects[1]);
  end if;
  if project is not null and not exists (select from projects where id = project and user_id = p_user and not is_archived) then
    raise sqlstate 'PT404' using message = 'Project not found';
  end if;
  if area is not null and not exists (select from areas where id = area and user_id = p_user and not is_archived) then
    raise sqlstate 'PT404' using message = 'Area not found';
  end if;
  if previous is not null then
    select metadata->'workspace' into prior from notes where id = previous and user_id = p_user
      and not is_archived
      and (task is null or exists (select from task_notes where note_id = previous and task_id = task))
      and (project is null or exists (select from note_projects where note_id = previous and project_id = project))
      for update;
    if prior is null or (prior->>'task_id')::uuid is distinct from task
        or (prior->>'project_id')::uuid is distinct from project
        or not coalesce(case kind
          when 'decision' then prior->>'kind' = 'decision'
          when 'review' then prior->>'kind' = 'review_request'
          when 'resolution' then prior->>'kind' in ('blocker','delegation','review_request')
          else false end, false) then
      raise sqlstate 'PT409' using message = 'Select a matching item in the same scope';
    end if;
  end if;
  if kind in ('project_memory','task_brief','checkpoint','preferences') then
    slot := concat_ws(':', kind, task, project, area);
  end if;
  select coalesce(client_name,name) into actor from api_keys where id = p_actor and user_id = p_user;
  info := jsonb_strip_nulls(jsonb_build_object(
    'kind',kind,'task_id',task,'project_id',project,'area_id',area,
    'previous',previous,'slot',slot,'actor',coalesce(actor,'user'),'api_key_id',p_actor,
    'state',p_input->>'state','assigned_to',p_input->>'assigned_to','trigger',p_input->>'trigger',
    'recording_mode',p_input->>'recording_mode','request',request_key,'fingerprint',fingerprint));
  if kind = 'handoff' then
    title := case when p_input ? 'trigger' then 'Auto-checkpoint · ' else 'Handoff · ' end
      || left(task_name, 175) || ' · ' || to_char(now() at time zone 'UTC','YYYY-MM-DD HH24:MI "UTC"');
  end if;
  if p_input ? 'expected_updated_at' then
    update notes set name = title, content = p_content, metadata = metadata || jsonb_build_object('workspace',info)
      where user_id = p_user and not is_archived and metadata->'workspace'->>'slot' = slot
        and (metadata->'workspace'->>'project_id')::uuid is not distinct from project
        and updated_at = (p_input->>'expected_updated_at')::timestamptz
        and (task is null or exists (select from task_notes where note_id = notes.id and task_id = task))
        and (project is null or exists (select from note_projects where note_id = notes.id and project_id = project))
        and (area is null or exists (select from note_areas where note_id = notes.id and area_id = area))
      returning * into saved;
    if not found then raise sqlstate 'PT409' using message = 'Read the latest note and reconcile changes'; end if;
  else
    insert into note_types(user_id,name,slug) values(p_user,label,replace(kind,'_','-'))
      on conflict(user_id,slug) do nothing;
    insert into notes(user_id,name,slug,content,type,status,metadata,project_id,area_id)
      values(p_user,title,kind || '-' || gen_random_uuid(),p_content,label,'active',
             jsonb_build_object('workspace',info),project,area) returning * into saved;
    if task is not null then insert into task_notes(task_id,note_id) values(task,saved.id) on conflict do nothing; end if;
    if project is not null then insert into note_projects(project_id,note_id) values(project,saved.id) on conflict do nothing; end if;
    if area is not null then insert into note_areas(area_id,note_id) values(area,saved.id) on conflict do nothing; end if;
  end if;
  return jsonb_build_object('id',saved.id,'name',saved.name,'updated_at',saved.updated_at,
    'created_at',saved.created_at,'task_id',task,'project_id',project,'actor',info->>'actor');
end;
$$;
revoke all on function public.save_workspace_note(text,uuid,jsonb,text) from public, anon, authenticated;
grant execute on function public.save_workspace_note(text,uuid,jsonb,text) to service_role;
