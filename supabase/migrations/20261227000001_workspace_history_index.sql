-- On populated databases, apply in a maintenance window. This transactional
-- build blocks writes to task_revisions, including task edits that log revisions.
-- Workspace change feeds read one user's revisions in stable 100-row pages.
-- Keep task_revisions_task for the separate per-task context query.
create index task_revisions_user_changed
  on public.task_revisions (user_id, changed_at desc, id);
