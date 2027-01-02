-- Keep the current definition of activity, including primary-only task areas.
-- Avoid touching the parent timestamp when its inactive flag has not changed.
create or replace function public.update_topic_inactive_status(target_topic_id uuid)
returns void language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  active boolean;
begin
  if target_topic_id is null then return; end if;
  select exists (select from public.notes where topic_id = target_topic_id and not is_archived)
      or exists (select from public.resources where topic_id = target_topic_id and not is_archived)
    into active;
  update public.topics set inactive = not active
    where id = target_topic_id and inactive is distinct from (not active);
end;
$$;

create or replace function public.update_area_inactive_status(target_area_id uuid)
returns void language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  active boolean;
begin
  if target_area_id is null then return; end if;
  -- Separate the primary and junction paths so either can stop at one match.
  select exists (select from public.goals where area_id = target_area_id and not is_archived)
      or exists (select from public.projects where area_id = target_area_id and not is_archived)
      or exists (select from public.tasks where area_id = target_area_id and not is_archived and not is_completed)
      or exists (select from public.notes where area_id = target_area_id and not is_archived)
      or exists (select from public.resources where area_id = target_area_id and not is_archived)
      or exists (
        select from public.goal_areas a join public.goals g on g.id = a.goal_id
        where a.area_id = target_area_id and not g.is_archived
      )
      or exists (
        select from public.project_areas a join public.projects p on p.id = a.project_id
        where a.area_id = target_area_id and not p.is_archived
      )
      or exists (
        select from public.note_areas a join public.notes n on n.id = a.note_id
        where a.area_id = target_area_id and not n.is_archived
      )
      or exists (
        select from public.resource_areas a join public.resources r on r.id = a.resource_id
        where a.area_id = target_area_id and not r.is_archived
      )
    into active;
  update public.areas set inactive = not active
    where id = target_area_id and inactive is distinct from (not active);
end;
$$;
