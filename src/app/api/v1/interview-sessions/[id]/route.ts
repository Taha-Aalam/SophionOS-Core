import { withApiLogging } from "@/lib/api/api-log";
import { read } from "../handlers";

export const GET = withApiLogging("/api/v1/interview-sessions/:id", read);
