-- Matches the non-archived workspace page predicate and stable tie breaker.
create index notes_workspace_page on public.notes (user_id, created_at desc, id)
where not is_archived and metadata -> 'workspace' is not null;
