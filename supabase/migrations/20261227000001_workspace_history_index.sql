-- Workspace change feeds read one user's revisions in stable 100-row pages.
-- Keep task_revisions_task for the separate per-task context query.
create index task_revisions_user_changed
  on public.task_revisions (user_id, changed_at desc, id);
