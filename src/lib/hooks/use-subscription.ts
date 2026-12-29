"use client";

import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/components/providers/auth-provider";
import type { SubscriptionSummary } from "@/lib/api/subscription-summary";

export type { SubscriptionSummary };

/** Share the in-flight request and last successful summary only within an account. */
export function useSubscription() {
  const { user } = useAuth();
  const { data } = useQuery({
    queryKey: ["subscription", user?.id],
    enabled: !!user,
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }): Promise<SubscriptionSummary> => {
      const res = await fetch("/api/v1/user/subscription", { signal });
      const next = res.ok ? (await res.json())?.data : null;
      if (!next) throw new Error("Could not load subscription");
      return {
        tier: next.tier ?? "free",
        isPaid: next.isPaid === true,
        cohortMember: next.cohortMember === true,
      };
    },
  });
  return { data: data ?? null };
}
