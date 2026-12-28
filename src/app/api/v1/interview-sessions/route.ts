import { withApiLogging } from "@/lib/api/api-log";
import { read, write } from "./handlers";

export const GET = withApiLogging("/api/v1/interview-sessions", request => read(request));
const start = write("start");
export const POST = withApiLogging("/api/v1/interview-sessions", request => start(request));
