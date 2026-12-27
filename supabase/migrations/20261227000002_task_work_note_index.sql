-- The note FK cascades on deletion. Only result events with a linked note
-- can match, so drafts and other unlinked work need no index entry.
create index task_work_note
  on public.task_work (note_id) where note_id is not null;
