import type { SupabaseClient } from "@supabase/supabase-js"

import { topicService } from "../services/topic.service"

export async function serverFetchTopics(
  supabase: SupabaseClient,
  userId: string,
) {
  return topicService.list(userId, { supabase })
}
