"use client";

import { useQuery } from "@tanstack/react-query";

import { useAuth } from "@/components/providers/auth-provider";
import { knowledgeService } from "@/lib/services/knowledge.service";

export const KNOWLEDGE_SEARCH_KEY = "knowledge-search";

export function localMatches<T extends { name: string; is_archived?: boolean }>(
  rows: T[],
  query: string,
): T[] {
  const term = query.trim().toLowerCase();
  if (term.length < 2) return [];
  const matches: T[] = [];
  for (const row of rows) {
    if (!row.is_archived && row.name.toLowerCase().includes(term)) matches.push(row);
    if (matches.length === 20) break;
  }
  return matches;
}

export function useKnowledgeSearch(query: string, ready: boolean) {
  const { user } = useAuth();
  const term = query.trim();
  const enabled = !!user && ready && term.length >= 2;
  const key = [KNOWLEDGE_SEARCH_KEY, user?.id ?? null, term];
  const notes = useQuery({
    queryKey: [...key, "notes"],
    queryFn: () => knowledgeService.notes(user!.id, term),
    enabled,
  });
  const resources = useQuery({
    queryKey: [...key, "resources"],
    queryFn: () => knowledgeService.resources(user!.id, term),
    enabled,
  });
  const topics = useQuery({
    queryKey: [...key, "topics"],
    queryFn: () => knowledgeService.topics(user!.id, term),
    enabled,
  });
  return { notes, resources, topics };
}
