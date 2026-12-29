import { createHmac, timingSafeEqual } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { z } from "zod";
import { invalidateEntitlementCaches } from "@/lib/api/subscription";
import { logApiFailure, withApiLogging } from "@/lib/api/api-log";

/**
 * Billing webhook receiver (provider-agnostic skeleton).
 *
 * SEC-2026-005: Verifies a shared HMAC (or bearer) secret before mutating
 * entitlements. Wire the concrete provider (Dodo/Stripe/etc.) event shapes here
 * when checkout goes live. Until then this route rejects unsigned payloads.
 *
 * Configure:
 *   BILLING_WEBHOOK_SECRET — required
 *   Header: x-billing-signature = hex(hmac_sha256(rawBody, secret))
 *   Or Authorization: Bearer <BILLING_WEBHOOK_SECRET>
 */

export const runtime = "nodejs";

const billingEvent = z.looseObject({
  id: z.string().trim().min(1),
  type: z.string().trim().min(1),
  user_id: z.string().trim().min(1).optional(),
  tier: z.enum(["free", "pro", "lifetime", "max"]).optional(),
  status: z.enum(["active", "past_due", "canceled"]).optional(),
}).refine(event =>
  !["subscription.updated", "subscription.created", "checkout.completed"].includes(event.type)
  || !!(event.user_id && event.tier),
);

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

function verifySignature(rawBody: string, request: NextRequest, secret: string): boolean {
  const bearer = request.headers.get("authorization");
  if (bearer?.toLowerCase().startsWith("bearer ")) {
    const token = bearer.slice(7).trim();
    if (token && safeEqual(token, secret)) return true;
  }

  const sig = request.headers.get("x-billing-signature")?.trim();
  if (!sig) return false;

  const hmac = createHmac("sha256", secret).update(rawBody).digest("hex");
  return safeEqual(sig, hmac);
}

async function handlePost(request: NextRequest) {
  const secret = process.env.BILLING_WEBHOOK_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: { code: "NOT_CONFIGURED", message: "Billing webhook secret not configured" } },
      { status: 503 },
    );
  }

  const rawBody = await request.text();
  if (!verifySignature(rawBody, request, secret)) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Invalid webhook signature" } },
      { status: 401 },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "Invalid JSON body" } },
      { status: 400 },
    );
  }

  const result = billingEvent.safeParse(parsed);
  if (!result.success) {
    return NextResponse.json(
      { error: { code: "VALIDATION_ERROR", message: "Invalid billing event" } },
      { status: 400 },
    );
  }

  try {
    const event = result.data;
    const { data: applied, error } = await createAdminClient()
      .rpc("apply_billing_event", { p_event: event });
    if (error || typeof applied !== "boolean") throw new Error(error?.message ?? "Missing event result");
    if (!applied) return NextResponse.json({ data: { ok: true, duplicate: true } });
    if (event.user_id) invalidateEntitlementCaches(event.user_id);
    return NextResponse.json({ data: { ok: true } });
  } catch (err) {
    // Route-specific 500 envelope (kept byte-identical); the shared error line
    // still records the real cause for the log.
    logApiFailure({ err, status: 500, code: "INTERNAL" });
    return NextResponse.json(
      { error: { code: "INTERNAL", message: "Webhook processing failed" } },
      { status: 500 },
    );
  }
}

export const POST = withApiLogging("/api/v1/billing/webhook", handlePost);
