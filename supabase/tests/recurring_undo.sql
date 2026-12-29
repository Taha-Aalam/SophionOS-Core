-- Run with psql -X -v ON_ERROR_STOP=1 against a migrated local Supabase.
begin;
set local plpgsql.check_asserts = on;
set local request.jwt.claims = '{"sub":"undo_test_user","role":"authenticated"}';
do $$
declare
  parent uuid;
  child uuid;
begin
  insert into tasks(user_id,name,is_recurring,repeat_every,repeat_cycle,due_date,status)
    values ('undo_test_user','Undo test',true,1,'days',current_date,'in_progress')
    returning id into parent;
  select spawned_task_id into child from complete_recurring_task(parent,current_date+1,'in_progress');

  -- The toast still points to the same child after the user works on it.
  update tasks set is_completed=true,status='completed',completed_at=now() where id=child;
  begin
    perform undo_complete_recurring_task(parent,child);
    assert false, 'stale undo deleted a completed child';
  exception when sqlstate 'P0001' then
    assert sqlerrm like '%no longer active%';
  end;
  assert (select is_completed from tasks where id=parent);
  assert exists(select from tasks where id=child);

  update tasks set is_completed=false,status='todo',completed_at=null,is_archived=true where id=child;
  begin
    perform undo_complete_recurring_task(parent,child);
    assert false, 'stale undo deleted an archived child';
  exception when sqlstate 'P0001' then
    assert sqlerrm like '%no longer active%';
  end;
  update tasks set is_archived=false where id=child;
  update tasks set is_completed=false,status='todo',completed_at=null where id=parent;
  begin
    perform undo_complete_recurring_task(parent,child);
    assert false, 'stale undo accepted a reopened parent';
  exception when sqlstate 'P0001' then
    assert sqlerrm like '%no longer completed%';
  end;
  update tasks set is_completed=true,status='completed',completed_at=now() where id=parent;
  perform undo_complete_recurring_task(parent,child);
  assert not exists(select from tasks where id=child);
  assert (select status='in_progress' and not is_completed from tasks where id=parent);
end $$;
rollback;
