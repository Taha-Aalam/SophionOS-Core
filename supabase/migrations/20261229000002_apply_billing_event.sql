-- Commit the receipt and the entitlement as one operation. The unique event
-- ID serializes concurrent deliveries and rolls back with a failed upsert.
create function public.apply_billing_event(p_event jsonb)
returns boolean language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  insert into public.billing_events(provider_event_id, event_type, user_id, payload)
  values (p_event->>'id', p_event->>'type', p_event->>'user_id', p_event)
  on conflict (provider_event_id) do nothing;
  if not found then return false; end if;

  if p_event->>'type' in ('subscription.created', 'subscription.updated', 'checkout.completed') then
    insert into public.subscriptions(user_id, tier, status)
    values (p_event->>'user_id', p_event->>'tier', coalesce(p_event->>'status', 'active'))
    on conflict (user_id) do update
      set tier = excluded.tier, status = excluded.status, updated_at = now();
  end if;
  return true;
end $$;
revoke all on function public.apply_billing_event(jsonb) from public, anon, authenticated;
grant execute on function public.apply_billing_event(jsonb) to service_role;
