import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { AppError } from "@/lib/api/error-handler";
import { GET, POST } from "@/app/api/v1/interview-sessions/route";
import { GET as report } from "@/app/api/v1/interview-sessions/[id]/route";
import { POST as append } from "@/app/api/v1/interview-sessions/[id]/turns/route";
import { POST as finalize } from "@/app/api/v1/interview-sessions/[id]/finalize/route";
import { recordApiMutationAudit } from "@/lib/audit/audit-service";

const { rpc, paid, key, limit, clerk, from } = vi.hoisted(() => ({
  clerk: vi.fn(), from: vi.fn(),
  rpc: vi.fn(), paid: vi.fn(), key: vi.fn(), limit: vi.fn(),
}));
vi.mock("@clerk/nextjs/server", () => ({ auth: clerk }));
vi.mock("@/lib/supabase/server", () => ({ createDataClient: () => ({ from }) }));
vi.mock("@/lib/api/api-key-service", () => ({ validateApiKey: key }));
vi.mock("@/lib/api/subscription", () => ({ requirePaidTier: paid }));
vi.mock("@/lib/api/ai-access-service", () => ({
  getAiAccessSettings: async () => ({ ai_access_enabled: true, ai_write_access_enabled: true }),
}));
vi.mock("@/lib/audit/audit-service", () => ({ recordApiMutationAudit: vi.fn(), createRequestId: () => "req" }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));
vi.mock("@/lib/api/rate-limiter", () => ({ rateLimit: limit }));

const id = "2a70d61a-e398-46df-ae5c-773ed545c507";
const ctx = { params: Promise.resolve({ id }) };
const url = "http://localhost/api/v1/interview-sessions";
const headers = { authorization: "Bearer sop_test" };
const req = (body: unknown, path = "", type = "application/json") =>
  new NextRequest(url + path, { method: "POST", headers: { ...headers, "content-type": type }, body: JSON.stringify(body) });
const start = () => POST(req({ kind: "interview" }));

beforeEach(() => {
  vi.clearAllMocks();
  clerk.mockResolvedValue({ userId: null });
  limit.mockResolvedValue({ success: true });
  key.mockResolvedValue({ userId: "owner", accessMode: "write_enabled", interviewEnabled: true });
});

it("lets downgraded owners list summaries and read only completed reports without turns", async () => {
  clerk.mockResolvedValue({ userId: "owner" });
  const query = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
    range: vi.fn().mockResolvedValue({ data: [{ id }] }),
    maybeSingle: vi.fn().mockResolvedValueOnce({ data: { id, final_report: "private" } })
      .mockResolvedValueOnce({ data: null }),
  };
  from.mockReturnValue(query);
  const page = await GET(new NextRequest(url + "?page=2&status=complete"));
  expect(page.status).toBe(200);
  expect(page.headers.get("cache-control")).toContain("no-store");
  expect(query.range).toHaveBeenCalledWith(20, 39);
  expect(query.select.mock.calls[0][0]).not.toMatch(/turns|final_report|self_check/);
  const detail = () => report(new NextRequest(url + "/" + id), ctx);
  expect((await (await detail()).json()).data.final_report).toBe("private");
  expect(query.select.mock.calls[1][0]).not.toContain("turns");
  expect((await detail()).status).toBe(404);
  expect(query.eq.mock.calls.filter(([column]) => column === "user_id")).toEqual(
    Array(3).fill(["user_id", "owner"]),
  );
  expect(query.eq).toHaveBeenCalledWith("id", id);
  expect(query.eq.mock.calls.filter(([column]) => column === "status")).toEqual(
    Array(3).fill(["status", "complete"]),
  );
  expect(paid).not.toHaveBeenCalled();
});

it("only audits a new session once and never logs the transcript", async () => {
  rpc.mockResolvedValueOnce({ data: { id, resumed: false } })
    .mockResolvedValueOnce({ data: { id, resumed: true, replayed: true, turns: [{ a: "private answer" }] } });
  expect((await start()).status).toBe(201);
  const res = await start();
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toContain("no-store");
  expect(res.headers.get("x-request-id")).toBeTruthy();
  expect(rpc).toHaveBeenCalledWith("mutate_interview_session", {
    p_user: "owner", p_action: "start", p_id: null, p_input: { kind: "interview" },
  });
  expect(recordApiMutationAudit).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(vi.mocked(recordApiMutationAudit).mock.calls)).not.toContain("private answer");
});

it("rejects invalid inputs and unauthorized requests before the database", async () => {
  expect((await GET(new NextRequest(url, { headers }))).status).toBe(403);
  expect((await GET(new NextRequest(url))).status).toBe(401);
  expect((await POST(req({}, "", "text/plain"))).status).toBe(415);
  expect((await POST(req({ kind: "interview", user_id: "other" }))).status).toBe(400);
  expect((await append(req({ a: " " }, "/" + id + "/turns"), ctx)).status).toBe(400);
  expect((await finalize(req({}, "/" + id + "/finalize"), ctx)).status).toBe(400);
  paid.mockRejectedValueOnce(new AppError("Upgrade", 403, "TIER_REQUIRED"));
  expect((await start()).status).toBe(403);
  limit.mockResolvedValueOnce({ success: false });
  expect((await start()).status).toBe(429);
  expect(rpc).not.toHaveBeenCalled();
});

it("preserves the UTC cooldown and sanitizes database failures", async () => {
  const error = { code: "CONSULT_RATE_LIMITED", next_available_at: "2027-03-12T00:00:00+00:00" };
  rpc.mockResolvedValueOnce({ data: { error } }).mockResolvedValueOnce({ error: { message: "private" } });
  const response = await POST(req({ kind: "consultation" }));
  expect(response.status).toBe(409);
  expect((await response.json()).error).toMatchObject({ ...error, next_available_at: "2027-03-12T00:00:00.000Z" });
  const failure = await start();
  expect(failure.status).toBe(500);
  expect(await failure.text()).not.toContain("private");
});
