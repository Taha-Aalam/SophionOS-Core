import { dehydrate, HydrationBoundary } from "@tanstack/react-query";
import { redirect } from "next/navigation";
import { auth } from "@clerk/nextjs/server";

import { createClient } from "@/lib/supabase/server";
import { makeQueryClient } from "@/lib/queries/server-query-client";
import { NOTES_QUERY_KEY } from "@/lib/hooks/use-notes";
import { serverFetchNoteByIdentifier } from "@/lib/queries/note-detail.queries";
import { NoteDetailContent } from "./note-detail-content";

export default async function NoteDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { userId } = await auth();
  if (!userId) redirect("/login");

  const supabase = await createClient();
  const queryClient = makeQueryClient();
  // The metadata panel has its own useNoteTypes query. Only the note
  // and its links are required to start editing.
  await queryClient.fetchQuery({
    queryKey: [NOTES_QUERY_KEY, "detail", userId, id],
    queryFn: () => serverFetchNoteByIdentifier(supabase, userId, id),
  });

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <NoteDetailContent />
    </HydrationBoundary>
  );
}
