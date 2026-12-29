CREATE OR REPLACE FUNCTION public.undo_complete_recurring_task(
  p_completed_task_id uuid,
  p_spawned_task_id uuid
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id text := (select auth.jwt()->>'sub');
  v_spawned public.tasks;
  v_source public.tasks;
  v_restored_status public.task_status;
begin
  if current_setting('role', true) = 'service_role' then
    select user_id into v_user_id from public.api_keys
    where id::text = (current_setting('request.headers', true)::jsonb ->> 'x-sophionos-actor')
      and access_mode in ('write_limited', 'write_enabled') and revoked_at is null
      and (expires_at is null or expires_at > now());
  end if;
  if v_user_id is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_spawned
  from public.tasks
  where id = p_spawned_task_id and user_id = v_user_id
  for update;

  if not found then
    raise exception 'Spawned task % not found', p_spawned_task_id;
  end if;

  if v_spawned.recurrence_source_task_id is distinct from p_completed_task_id then
    raise exception 'Spawned task % is not linked to completed task %', p_spawned_task_id, p_completed_task_id;
  end if;

  -- An undo toast can outlive the next occurrence. Check the locked row,
  -- even when the caller already looked for a live child.
  if v_spawned.is_completed or v_spawned.is_archived or v_spawned.status in ('completed', 'archived')
     or exists (select from public.tasks where user_id = v_user_id and recurrence_source_task_id = v_spawned.id) then
    raise exception 'Spawned task % is no longer active', p_spawned_task_id;
  end if;

  select * into v_source
  from public.tasks
  where id = p_completed_task_id and user_id = v_user_id
  for update;

  if not found then
    raise exception 'Completed task % not found for current user', p_completed_task_id;
  end if;

  if v_source.is_archived or v_source.status = 'archived' then
    raise exception 'Task % has been archived', p_completed_task_id;
  end if;
  if v_source.is_completed is not true then
    raise exception 'Task % is no longer completed', p_completed_task_id;
  end if;

  delete from public.task_areas where task_id = p_spawned_task_id;
  delete from public.task_projects where task_id = p_spawned_task_id;
  delete from public.goal_tasks where task_id = p_spawned_task_id;
  delete from public.tasks where id = p_spawned_task_id;

  v_restored_status := coalesce(v_source.previous_status, 'todo');

  update public.tasks
  set
    is_completed = false,
    completed_at = null,
    status = v_restored_status,
    previous_status = null,
    updated_at = now()
  where id = p_completed_task_id;

  return p_completed_task_id;
end;
$$;
