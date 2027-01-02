-- Keep the unique constraints and their backing indexes. Fail closed on
-- schema drift, including a partial or invalid replacement.
do $$
declare
  pair record;
begin
  for pair in select * from (values
    ('idx_user_settings_user_key', 'user_settings_user_id_key_key'),
    ('idx_subscriptions_user_id', 'subscriptions_user_id_key'),
    ('idx_api_keys_key_hash', 'api_keys_key_hash_key')
  ) as pairs(extra, retained)
  loop
    if to_regclass('public.' || pair.extra) is null then continue; end if;
    if not exists (
      select from pg_index a join pg_index b using (indrelid)
      join pg_constraint c on c.conindid = b.indexrelid and c.contype = 'u'
      where a.indexrelid = to_regclass('public.' || pair.extra)
        and b.indexrelid = to_regclass('public.' || pair.retained)
        and not a.indisunique and b.indisunique and b.indisvalid and b.indisready
        and a.indkey = b.indkey and a.indclass = b.indclass
        and a.indcollation = b.indcollation and a.indoption = b.indoption
        and a.indpred is null and b.indpred is null
        and a.indexprs is null and b.indexprs is null
    ) then
      raise exception 'No matching unique constraint for %', pair.extra;
    end if;
    execute format('drop index public.%I', pair.extra);
  end loop;
end $$;
