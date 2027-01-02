import type { SupabaseClient } from "@supabase/supabase-js";

import { hydrateResourceRelations } from "../services/resource.service";
import type { Resource } from "../types/domain.types";
import { LIST_SAFETY_CAP } from "../utils/constants";

// Project membership lives in resource_projects, never on a resource row.
export const RESOURCE_SELECT =
  "id, user_id, area_id, topic_id, name, url, type, status, favorite, is_archived, metadata, created_at, updated_at";

export async function serverFetchResources(
  supabase: SupabaseClient,
  userId: string,
) {
  const { data, error } = await supabase
    .from("resources")
    .select(RESOURCE_SELECT)
    .eq("user_id", userId)
    .eq("is_archived", false)
    .order("updated_at", { ascending: false })
    .limit(LIST_SAFETY_CAP);

  // Surface the error instead of swallowing it into an empty array. A
  // transient failure here (e.g. an auth token rotating mid-render or a
  // pooled-connection hiccup) would otherwise dehydrate an empty *success*
  // state, which the client trusts permanently (refetchOnMount is off), so
  // the page sticks on "no resources" until enough hard refreshes happen to
  // land a successful fetch. Throwing leaves the prefetched query in an error
  // state — React Query does not dehydrate errored queries, so the client
  // mounts with no cached data and fetches it itself on mount, recovering
  // automatically.
  if (error) {
    throw error;
  }

  return hydrateResourceRelations((data ?? []) as Resource[], supabase);
}
