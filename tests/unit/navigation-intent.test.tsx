// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useClickableProps } from "@/components/ui/clickable";

function Card({ open, prepare }: { open: () => void; prepare: () => void }) {
  return <div {...useClickableProps(open, prepare)} data-testid="card">
    <button>Star</button>
  </div>;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("skips passing pointers and cancels scheduled work on unmount", () => {
  vi.useFakeTimers();
  const prepare = vi.fn();
  const { unmount } = render(<Card open={vi.fn()} prepare={prepare} />);
  const card = screen.getByTestId("card");
  fireEvent.pointerEnter(card, { pointerType: "mouse" });
  fireEvent.pointerLeave(card);
  vi.advanceTimersByTime(200);
  expect(prepare).not.toHaveBeenCalled();
  fireEvent.pointerEnter(card, { pointerType: "mouse" });
  vi.advanceTimersByTime(130);
  expect(prepare).toHaveBeenCalledOnce();
  fireEvent.pointerEnter(card, { pointerType: "mouse" });
  unmount();
  vi.advanceTimersByTime(200);
  expect(prepare).toHaveBeenCalledOnce();
});

it("prefetches for keyboard focus, respects nested controls and works offline", () => {
  vi.useFakeTimers();
  const open = vi.fn();
  const prepare = vi.fn();
  render(<Card open={open} prepare={prepare} />);
  const card = screen.getByTestId("card");
  vi.spyOn(card, "matches").mockReturnValue(true);
  fireEvent.focus(card);
  vi.advanceTimersByTime(130);
  expect(prepare).toHaveBeenCalledOnce();
  fireEvent.keyDown(screen.getByText("Star"), { key: "Enter" });
  expect(open).not.toHaveBeenCalled();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  fireEvent.pointerEnter(card, { pointerType: "mouse" });
  vi.advanceTimersByTime(130);
  expect(prepare).toHaveBeenCalledOnce();
  fireEvent.keyDown(card, { key: "Enter" });
  expect(open).toHaveBeenCalledOnce();
});