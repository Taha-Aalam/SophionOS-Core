// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider, useI18n } from "@/components/providers/i18n-provider";
import { QueryProvider } from "@/components/providers/query-provider";
import { loadLocaleDictionary } from "@/lib/i18n/loaders";

vi.mock("@/components/providers/auth-provider", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/lib/i18n/loaders", () => ({ loadLocaleDictionary: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function mount() {
  return renderHook(useI18n, {
    wrapper: ({ children }) => (
      <QueryProvider><I18nProvider hasStoredLocale>{children}</I18nProvider></QueryProvider>
    ),
  });
}

it("keeps the last requested language and direction when a slow dictionary finishes", async () => {
  const pending = Promise.withResolvers<Record<string, never>>();
  vi.mocked(loadLocaleDictionary).mockReturnValueOnce(pending.promise);
  const { result } = mount();
  const slow = result.current.setLocale("ar", false);
  await act(async () => result.current.setLocale("en", false));
  await act(async () => { pending.resolve({}); await slow; });
  expect(result.current.locale).toBe("en");
  expect(document.documentElement.dir).toBe("ltr");
});

it("can retry a failed dictionary without reloading the page", async () => {
  vi.mocked(loadLocaleDictionary).mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({});
  const { result } = mount();
  await act(async () => { await result.current.setLocale("fr", false); });
  expect(result.current.locale).toBe("en");
  await act(async () => result.current.setLocale("fr", false));
  expect(result.current.locale).toBe("fr");
});
