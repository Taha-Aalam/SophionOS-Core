-- Scopes were arbitrary metadata before this release. Require a fresh opt-in.
update public.api_keys set scopes = array_remove(scopes, 'interview:write')
where 'interview:write' = any(scopes);

-- A downgrade must also clear the grant for keys edited outside Settings.
create function public.clear_interview_grant() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  new.scopes := array_remove(new.scopes, 'interview:write');
  return new;
end;
$$;
create trigger clear_interview_grant before insert or update of access_mode, scopes on public.api_keys
  for each row when (new.access_mode <> 'write_enabled' and 'interview:write' = any(new.scopes))
  execute function public.clear_interview_grant();

create table public.interview_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null,
  kind text not null check (kind in ('interview','consultation')),
  status text not null default 'active' check (status in ('active','complete','abandoned')),
  turns jsonb not null default '[]' check (jsonb_typeof(turns) = 'array' and jsonb_array_length(turns) <= 64),
  self_check jsonb,
  final_report text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  check ((status = 'complete') = (completed_at is not null)
     and (status = 'complete') = (self_check is not null)
     and (status = 'complete') = (final_report is not null))
);
create unique index interview_active on public.interview_sessions(user_id, kind) where status = 'active';
create unique index interview_completed on public.interview_sessions(user_id) where kind = 'interview' and status = 'complete';
create index interview_history on public.interview_sessions(user_id, kind, completed_at desc) where status = 'complete';

alter table public.interview_sessions enable row level security;
revoke all on public.interview_sessions from public, anon, authenticated;
grant select on public.interview_sessions to authenticated;
grant all on public.interview_sessions to service_role;
create policy interview_owner on public.interview_sessions for select to authenticated
  using (user_id = auth.jwt()->>'sub');

-- The API supplies validated input and the authenticated user. Serialize on
-- the existing subscription even when there is no session row yet to lock.
create function public.mutate_interview_session(p_user text, p_action text, p_id uuid, p_input jsonb)
returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  s interview_sessions%rowtype;
  requested_kind text := p_input->>'kind';
  prior jsonb;
  available timestamptz;
  resumed boolean;
  expected integer := (p_input->>'expected_turn_count')::integer;
  n integer;
  entry jsonb;
  stamp timestamptz;
  checklist jsonb := p_input->'self_check';
  answered jsonb;
  skipped jsonb;
begin
  perform 1 from subscriptions where user_id = p_user and status = 'active'
    and tier in ('pro','lifetime','max') for update;
  if not found then return '{"error":{"code":"TIER_REQUIRED"}}'; end if;
  if exists (select from account_deletion_requests where clerk_user_id = p_user and status <> 'cancelled') then
    return '{"error":{"code":"ACCOUNT_DELETION_SCHEDULED"}}';
  end if;
  stamp := clock_timestamp();

  if p_action = 'start' then
    select * into s from interview_sessions where user_id = p_user and kind = requested_kind and status = 'active';
    resumed := found;
    select jsonb_build_object('final_report',final_report,'self_check',self_check,'completed_at',completed_at)
      into prior from interview_sessions where user_id = p_user and kind = 'interview' and status = 'complete';
    if requested_kind = 'interview' and prior is not null then
      return '{"error":{"code":"INTERVIEW_ALREADY_COMPLETED"}}';
    end if;
    if requested_kind = 'consultation' then
      if prior is null then return '{"error":{"code":"INTERVIEW_REQUIRED"}}'; end if;
      if not resumed then
        select completed_at + interval '2160 hours' into available from interview_sessions
          where user_id = p_user and kind = 'consultation' and status = 'complete'
          order by completed_at desc limit 1;
        if now() < available then
          return jsonb_build_object('error',jsonb_build_object('code','CONSULT_RATE_LIMITED','next_available_at',available));
        end if;
      end if;
    end if;
    if not resumed then
      insert into interview_sessions(user_id,kind,created_at,updated_at)
        values(p_user,requested_kind,stamp,stamp) returning * into s;
    end if;
    return jsonb_build_object('id',s.id,'kind',s.kind,'resumed',resumed,'replayed',resumed,
        'turns',s.turns,'turn_count',jsonb_array_length(s.turns),'updated_at',s.updated_at)
      || case when prior is null then '{}'::jsonb else jsonb_build_object('interview_context',prior) end;
  end if;

  select * into s from interview_sessions where user_id = p_user and id = p_id for update;
  if not found then return '{"error":{"code":"NOT_FOUND"}}'; end if;
  n := jsonb_array_length(s.turns);
  if s.status <> 'active' then
    if expected = n and p_action = 'finalize' and s.status = 'complete'
       and s.self_check = checklist and s.final_report = p_input->>'final_report' then
      return jsonb_build_object('completed_at',s.completed_at,'replayed',true);
    elsif expected = n and p_action = 'abandon' and s.status = 'abandoned' and p_input @> '{"confirmed":true}' then
      return '{"status":"abandoned","replayed":true}';
    end if;
    return '{"error":{"code":"SESSION_NOT_ACTIVE"}}';
  end if;

  entry := p_input - 'expected_turn_count';
  if expected is distinct from n then
    if p_action = 'turn' and expected = n-1 and (s.turns->-1) - 'at' = entry then
      return jsonb_build_object('turn_count',n,'updated_at',s.updated_at,'replayed',true);
    end if;
    return '{"error":{"code":"SESSION_CHANGED"}}';
  end if;

  if p_action = 'turn' then
    -- Keep enough room for remaining topics and at least one actual answer.
    s.turns := s.turns || jsonb_build_object('q',entry->'q','a',entry->'a','dimension',entry->'dimension','at',stamp);
    if n >= 56 and (select n+1 + greatest(8-count(distinct t->>'dimension'),
        case when count(t->>'a') = 0 then 1 else 0 end) > 64 from jsonb_array_elements(s.turns) t) then
      return '{"error":{"code":"TURN_LIMIT"}}';
    end if;
    update interview_sessions set turns = s.turns, updated_at = stamp where user_id = p_user and id = p_id;
    return jsonb_build_object('turn_count',n+1,'updated_at',stamp);
  elsif p_action = 'abandon' and p_input @> '{"confirmed":true}' then
    update interview_sessions set status = 'abandoned', updated_at = stamp where user_id = p_user and id = p_id;
    return '{"status":"abandoned"}';
  elsif p_action = 'finalize' then
    select coalesce(jsonb_agg(topic order by topic) filter (where has_answer), '[]'),
           coalesce(jsonb_agg(topic order by topic) filter (where not has_answer), '[]')
      into answered, skipped from (
        select t->>'dimension' topic, bool_or(t->>'a' is not null) has_answer
        from jsonb_array_elements(s.turns) t group by 1
      ) evidence;
    if jsonb_array_length(answered) = 0 or jsonb_array_length(answered) + jsonb_array_length(skipped) <> 8
       or answered is distinct from (select coalesce(jsonb_agg(x order by x), '[]') from jsonb_array_elements_text(checklist->'dimensions_covered') x)
       or skipped is distinct from (select coalesce(jsonb_agg(x order by x), '[]') from jsonb_array_elements_text(checklist->'dimensions_skipped') x) then
      return '{"error":{"code":"COVERAGE_MISMATCH"}}';
    end if;
    update interview_sessions set status = 'complete', updated_at = stamp, completed_at = stamp,
      self_check = checklist, final_report = p_input->>'final_report' where user_id = p_user and id = p_id;
    return jsonb_build_object('completed_at',stamp);
  end if;
  return '{"error":{"code":"VALIDATION_ERROR"}}';
end;
$$;

revoke all on function public.mutate_interview_session(text,text,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.mutate_interview_session(text,text,uuid,jsonb) to service_role;
