import { withApiLogging } from "@/lib/api/api-log";
import { read, write } from "./handlers";

export const GET = withApiLogging("/api/v1/interview-sessions", request => read(request));
export const POST = withApiLogging("/api/v1/interview-sessions", write("start"));
