"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type Reminder = {
  id: string;
  kind: "interview_suggest" | "interview_resume_reminder" | "consultation_ready";
  session_kind: "interview" | "consultation";
  created_at: string;
  read_at: string | null;
};

const path = "/api/v1/user/notifications";

export function useNotifications(userId: string) {
  const client = useQueryClient();
  const queryKey = ["notifications", userId];
  const inbox = useQuery<Reminder[]>({
    queryKey,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    queryFn: async ({ signal }) => {
      const response = await fetch(path, { signal, cache: "no-store" });
      if (!response.ok) throw new Error("Could not load notifications");
      return (await response.json()).data;
    },
  });
  const update = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: "read" | "dismiss" }) => {
      const response = await fetch(path + "/" + encodeURIComponent(id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!response.ok) throw new Error("Could not update notification");
    },
    onSuccess: () => client.invalidateQueries({ queryKey }),
  });
  return { inbox, update };
}
