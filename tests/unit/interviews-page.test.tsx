// @vitest-environment jsdom
import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryProvider } from "@/components/providers/query-provider";
import InterviewsPage from "@/app/(dashboard)/interviews/page";
import en from "@/lib/i18n/dictionary";

const params = new URLSearchParams();
vi.mock("next/navigation", () => ({ useSearchParams: () => params }));
vi.mock("@/components/providers/auth-provider", () => ({ useAuth: () => ({ user: { id: "owner" } }) }));
vi.mock("@/components/providers/i18n-provider", () => ({
  useI18n: () => ({ t: (key: keyof typeof en) => en[key], formatDate: () => "Jan 1" }),
}));
afterEach(() => {
  cleanup();
  params.delete("id");
  vi.unstubAllGlobals();
});

it("shows a report without requiring paid status and never renders raw answers or HTML", async () => {
  const id = crypto.randomUUID();
  params.set("id", id);
  const fetch = vi.fn(async () => Response.json({ data: {
    id, kind: "interview", final_report: "<script>unsafe</script>", turns: [{ a: "Private turn" }],
    self_check: { dimensions_covered: ["identity_values"], dimensions_skipped: ["past_patterns"],
      key_contradictions_probed: 0, user_hesitations_explored: 0, open_risks: [], recommended_focus_areas: ["Read"] },
  } }));
  vi.stubGlobal("fetch", fetch);
  render(<QueryProvider><InterviewsPage /></QueryProvider>);
  expect(await screen.findByText("<script>unsafe</script>")).toBeVisible();
  expect(document.querySelector("script")).toBeNull();
  expect(screen.queryByText("Private turn")).toBeNull();
  expect(screen.getByText("Read")).toBeVisible();
  expect(screen.getAllByText("0")).toHaveLength(2);
  expect(fetch).toHaveBeenCalledWith("/api/v1/interview-sessions/" + id, expect.objectContaining({ cache: "no-store" }));
});

it.each([200, 500])("distinguishes an empty collection from a failure (%s)", async status => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ data: [] }, { status })));
  render(<QueryProvider><InterviewsPage /></QueryProvider>);
  expect(await screen.findByText(status === 200 ? "No completed reports yet" : "Try again")).toBeVisible();
});
