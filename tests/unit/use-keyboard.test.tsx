// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useKeyboardShortcut } from "@/lib/hooks/use-keyboard";

it("uses the latest shortcut and action with one listener until unmount", () => {
  const add = vi.spyOn(document, "addEventListener");
  const first = vi.fn();
  const next = vi.fn();
  const press = (key: string) =>
    document.dispatchEvent(new KeyboardEvent("keydown", { key, cancelable: true }));
  try {
    const { rerender, unmount } = renderHook(
      ({ key, action }) => useKeyboardShortcut((event) => event.key === key, action),
      { initialProps: { key: "a", action: first } },
    );
    rerender({ key: "b", action: next });
    expect(press("a")).toBe(true);
    expect(press("b")).toBe(false);
    expect(first).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(1);
    expect(add.mock.calls.filter(([type]) => type === "keydown")).toHaveLength(1);
    unmount();
    expect(press("b")).toBe(true);
    expect(next).toHaveBeenCalledTimes(1);
  } finally {
    add.mockRestore();
  }
});
