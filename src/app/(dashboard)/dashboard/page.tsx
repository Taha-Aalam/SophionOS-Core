import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { redirect } from "next/navigation";
import { auth } from "@clerk/nextjs/server";

import { createClient } from "@/lib/supabase/server";
import { makeQueryClient } from "@/lib/queries/server-query-client";
import { AREAS_QUERY_KEY } from "@/lib/hooks/use-areas";
import { GOALS_QUERY_KEY } from "@/lib/hooks/use-goals";
import { PROJECTS_QUERY_KEY } from "@/lib/hooks/use-projects";
import { TASKS_QUERY_KEY } from "@/lib/hooks/use-tasks";
import { NOTES_QUERY_KEY } from "@/lib/hooks/use-notes";
import { RESOURCES_QUERY_KEY } from "@/lib/hooks/use-resources";
import { TOPICS_QUERY_KEY } from "@/lib/hooks/use-topics";
import { CONTACTS_QUERY_KEY } from "@/lib/hooks/use-contacts";
import { serverFetchAreas } from "@/lib/queries/areas.queries";
import { serverFetchGoals } from "@/lib/queries/goals.queries";
import { serverFetchProjects } from "@/lib/queries/projects.queries";
import { serverFetchTasks } from "@/lib/queries/tasks.queries";
import { serverFetchNotes } from "@/lib/queries/notes.queries";
import { serverFetchResources } from "@/lib/queries/resources.queries";
import { serverFetchTopics } from "@/lib/queries/topics.queries";
import { serverFetchContacts } from "@/lib/queries/contacts.queries";

import { DashboardContent } from "./dashboard-content";

export default async function DashboardPage() {
  const { userId } = await auth();
  if (!userId) redirect("/login");

  const supabase = await createClient();
  const queryClient = makeQueryClient();

  // Hand pending reads to HydrationBoundary. Each client observer joins
  // its own promise instead of blocking the route on the slowest list.
  void Promise.allSettled([
    queryClient.prefetchQuery({
      queryKey: [AREAS_QUERY_KEY, "list", userId, {}],
      queryFn: () => serverFetchAreas(supabase, userId),
    }),
    queryClient.prefetchQuery({
      queryKey: [GOALS_QUERY_KEY, { status: "all" }],
      queryFn: () => serverFetchGoals(supabase, userId, { status: "all" }),
    }),
    queryClient.prefetchQuery({
      queryKey: [PROJECTS_QUERY_KEY, { status: "all" }],
      queryFn: () => serverFetchProjects(supabase, userId, { status: "all" }),
    }),
    queryClient.prefetchQuery({
      queryKey: [TASKS_QUERY_KEY],
      queryFn: () => serverFetchTasks(supabase, userId),
    }),
    queryClient.prefetchQuery({
      queryKey: [NOTES_QUERY_KEY, "list", userId, { includeArchived: true }],
      queryFn: () => serverFetchNotes(supabase, userId, { includeArchived: true }),
    }),
    queryClient.prefetchQuery({
      queryKey: [RESOURCES_QUERY_KEY, "list", userId, { status: "all" }],
      queryFn: () => serverFetchResources(supabase, userId),
    }),
    queryClient.prefetchQuery({
      queryKey: [TOPICS_QUERY_KEY, "list", userId],
      queryFn: () => serverFetchTopics(supabase, userId),
    }),
    queryClient.prefetchQuery({
      queryKey: [CONTACTS_QUERY_KEY, { archive: false }],
      queryFn: () => serverFetchContacts(supabase, userId),
    }),
  ]);

  return (
    <HydrationBoundary state={dehydrate(queryClient, {
      shouldDehydrateQuery: (query) => query.state.status !== "error",
    })}>
      <DashboardContent />
    </HydrationBoundary>
  );
}
