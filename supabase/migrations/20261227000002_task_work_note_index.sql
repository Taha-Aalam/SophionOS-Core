-- On populated databases, apply in a maintenance window. This transactional
-- build blocks writes to task_work, including new results and draft updates.
-- The note FK cascades on deletion. Only result events with a linked note
-- can match, so drafts and other unlinked work need no index entry.
create index task_work_note
  on public.task_work (note_id) where note_id is not null;
