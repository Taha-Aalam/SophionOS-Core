import { withApiLogging } from "@/lib/api/api-log";
import { write } from "../../handlers";

export const POST = withApiLogging("/api/v1/interview-sessions/:id/finalize", write("finalize"));
