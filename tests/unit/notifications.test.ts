import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "@/app/api/v1/user/notifications/route";
import { PATCH } from "@/app/api/v1/user/notifications/[id]/route";

const { clerk, from, limit } = vi.hoisted(() => ({ clerk: vi.fn(), from: vi.fn(), limit: vi.fn() }));
vi.mock("@clerk/nextjs/server", () => ({ auth: clerk }));
vi.mock("@/lib/api/api-key-service", () => ({ validateApiKey: async () => ({ userId: "owner" }) }));
vi.mock("@/lib/api/ai-access-service", () => ({ getAiAccessSettings: async () => ({ ai_access_enabled: true }) }));
vi.mock("@/lib/api/rate-limiter", () => ({ rateLimit: limit }));
vi.mock("@/lib/supabase/server", () => ({ createDataClient: () => ({ from }) }));

const url = "http://localhost/api/v1/user/notifications";
const headers = { authorization: "Bearer sop_test" };
const id = crypto.randomUUID();
const query = {
  select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
  range: vi.fn().mockResolvedValue({ data: [{ id }] }), update: vi.fn().mockReturnThis(),
  maybeSingle: vi.fn(),
};

beforeEach(() => {
  vi.clearAllMocks();
  from.mockReturnValue(query);
  clerk.mockResolvedValue({ userId: "owner" });
  limit.mockResolvedValue({ success: true });
});

it("lists only live reminders for the signed-in owner, unread first with stable pages", async () => {
  const response = await GET(new NextRequest(url + "?page=2"));
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect((await response.json()).data).toEqual([{ id }]);
  expect(from).toHaveBeenCalledWith("visible_notifications");
  expect(query.eq).toHaveBeenCalledWith("user_id", "owner");
  expect(query.select).toHaveBeenCalledWith("id,kind,session_kind,created_at,read_at");
  expect(query.order.mock.calls).toEqual(["unread", "created_at", "id"].map(key => [key, { ascending: false }]));
  expect(query.range).toHaveBeenCalledWith(20, 39);
});

it("rejects missing sessions, bearer keys, invalid pages and throttled requests", async () => {
  clerk.mockResolvedValueOnce({ userId: null });
  expect((await GET(new NextRequest(url))).status).toBe(401);
  expect((await GET(new NextRequest(url, { headers }))).status).toBe(403);
  expect((await GET(new NextRequest(url + "?page=0"))).status).toBe(400);
  limit.mockResolvedValueOnce({ success: false });
  expect((await GET(new NextRequest(url))).status).toBe(429);
  expect(from).not.toHaveBeenCalled();
});

function patch(body: unknown, uuid = id, extra = {}) {
  return PATCH(new NextRequest(url + "/" + uuid, {
    method: "PATCH", headers: { "content-type": "application/json", ...extra }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ id: uuid }) });
}

it("accepts only a dashboard action for a valid UUID", async () => {
  const read = { action: "read" };
  expect((await patch(read, id, headers)).status).toBe(403);
  expect((await patch(read, "foreign")).status).toBe(400);
  expect((await patch({ ...read, user_id: "foreign" })).status).toBe(400);
  expect((await patch({ action: "delete" })).status).toBe(400);
  expect((await patch(read, id, { "content-type": "text/plain" })).status).toBe(415);
  expect(from).not.toHaveBeenCalled();
});

it.each(["read", "dismiss"])("scopes %s and retries to an owned row, hiding foreign IDs", async action => {
  query.maybeSingle.mockResolvedValueOnce({ data: null }).mockResolvedValue({ data: { id } });
  expect((await patch({ action })).status).toBe(404);
  for (let i = 0; i < 2; i++) expect((await (await patch({ action })).json()).data).toEqual({ id });
  expect(query.eq).toHaveBeenCalledWith("user_id", "owner");
  expect(query.eq).toHaveBeenCalledWith("id", id);
  expect(query.update).toHaveBeenCalledWith({ [action === "read" ? "read_at" : "dismissed_at"]: expect.any(String) });
});
