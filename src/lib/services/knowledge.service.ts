import type { SupabaseClient } from "@supabase/supabase-js";
import { DatabaseError } from "../api/error-handler";
import { createClient } from "../supabase/client";
import type { Note, Resource } from "../types/domain.types";
import { topicService, type TopicWithCounts } from "./topic.service";

type ServiceOptions = { supabase?: SupabaseClient };
const NOTE_SELECT =
  "id, user_id, area_id, project_id, topic_id, name, content, slug, type, status, favorite, pin, is_archived, metadata, created_at, updated_at";
const RESOURCE_SELECT =
  "id, user_id, area_id, topic_id, name, url, reason, type, status, favorite, is_archived, metadata, created_at, updated_at";
const TOPIC_SELECT =
  "id, user_id, area_id, name, favorite, inactive, metadata, created_at, updated_at";

export interface KnowledgeSearchResults {
  notes: (Note & { excerpt: string })[];
  resources: Resource[];
  topics: TopicWithCounts[];
  counts: { notes: number; resources: number; topics: number };
}

export const knowledgeService = {
  async search(
    userId: string,
    query: string,
    options?: ServiceOptions,
  ): Promise<KnowledgeSearchResults> {
    const sb = options?.supabase ?? createClient();
    const q = query.trim();
    if (!q) {
      return {
        notes: [],
        resources: [],
        topics: [],
        counts: { notes: 0, resources: 0, topics: 0 },
      };
    }

    const p = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    const pattern = JSON.stringify(p);

    const [nr, rr, tr] = await Promise.all([
      sb
        .from("notes")
        .select(NOTE_SELECT)
        .eq("user_id", userId)
        .eq("is_archived", false)
        .or(`name.ilike.${pattern},content.ilike.${pattern}`)
        .order("updated_at", { ascending: false })
        .limit(20),
      sb
        .from("resources")
        .select(RESOURCE_SELECT)
        .eq("user_id", userId)
        .eq("is_archived", false)
        .or(`name.ilike.${pattern},url.ilike.${pattern},reason.ilike.${pattern}`)
        .order("updated_at", { ascending: false })
        .limit(20),
      sb
        .from("topics")
        .select(TOPIC_SELECT)
        .eq("user_id", userId)
        .ilike("name", p)
        .order("name")
        .limit(20),
    ]);

    for (const result of [nr, rr, tr]) {
      if (result.error) throw new DatabaseError(result.error.message);
    }
    const notes = ((nr.data ?? []) as Note[]).map(note => {
      const text = note.content ?? "";
      const start = Math.max(0, text.toLowerCase().indexOf(q.toLowerCase()) - 80);
      return { ...note, content: null, excerpt: text.slice(start, start + 240) };
    });
    const resources = (rr.data ?? []) as Resource[];
    const topics = await topicService.enrichWithCounts((tr.data ?? []) as TopicWithCounts[], {
      // Enrichment must run on the request's data client: on the API-key/MCP
      // path there is no browser session client, and falling back to
      // createClient() here 500s every search that matches a topic name.
      supabase: sb,
    });

    return {
      notes,
      resources,
      topics,
      counts: { notes: notes.length, resources: resources.length, topics: topics.length },
    };
  },
};
