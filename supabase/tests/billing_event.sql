-- Run with psql -X -v ON_ERROR_STOP=1 on a migrated local Supabase stack.
begin;
set local plpgsql.check_asserts = on;
set local role service_role;
do $$
declare
  evt jsonb := '{"id":"test-replay-1","type":"subscription.updated","user_id":"test-billing-replay","tier":"pro"}';
begin
  assert not has_function_privilege('authenticated','public.apply_billing_event(jsonb)','execute');
  assert apply_billing_event(evt);
  assert apply_billing_event(evt || '{"id":"test-replay-2","tier":"free"}');
  assert not apply_billing_event(evt);
  assert (select tier='free' from subscriptions where user_id='test-billing-replay');

  evt := evt || '{"id":"test-replay-3"}';
  begin
    perform apply_billing_event(evt || '{"tier":"invalid"}');
    assert false, 'write should fail';
  exception when check_violation then null;
  end;
  assert not exists(select from billing_events where provider_event_id=evt->>'id');
  assert apply_billing_event(evt);
  assert (select tier='pro' from subscriptions where user_id='test-billing-replay');
end $$;
rollback;
