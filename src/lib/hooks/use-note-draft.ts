"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useUpdateNote } from "./use-notes";

type Draft = {
  content: string;
  state: "dirty" | "saving" | "failed" | "saved";
};

// Keep unsaved text in this session's query client, separate from the server
// cache. A refetch, failed optimistic write or sibling field edit cannot
// replace what the user is typing. No note bodies go into browser storage.
export function useNoteDraft(userId?: string, id?: string) {
  const client = useQueryClient();
  const key = useMemo(() => ["note-draft", userId, id], [userId, id]);
  const { data: draft } = useQuery<Draft | null>({
    queryKey: key,
    queryFn: () => null,
    enabled: false,
    gcTime: 30 * 60_000,
  });
  const { mutateAsync } = useUpdateNote();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const current = client.getQueryData<Draft>(key);
    if (!id || !current || (current.state !== "dirty" && current.state !== "failed")) return;
    const saving = client.setQueryData<Draft>(key, { ...current, state: "saving" });
    try {
      await mutateAsync({ id, input: { content: current.content } });
      if (client.getQueryData(key) !== saving) return;
      const saved = client.setQueryData<Draft>(key, { ...current, state: "saved" });
      setTimeout(() => {
        if (client.getQueryData(key) === saved) client.setQueryData(key, null);
      }, 2000);
    } catch {
      if (client.getQueryData(key) === saving) {
        client.setQueryData<Draft>(key, { ...current, state: "failed" });
      }
    }
  }, [client, id, key, mutateAsync]);

  useEffect(() => () => {
    if (timer.current) void flush();
  }, [flush]);

  useEffect(() => {
    if (!draft || draft.state === "saved") return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [draft]);

  const change = useCallback((content: string) => {
    client.setQueryData<Draft>(key, { content, state: "dirty" });
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 450);
  }, [client, flush, key]);

  const discard = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    client.setQueryData(key, null);
  };
  return { draft, change, flush, discard };
}
