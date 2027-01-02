import React from "react";

/**
 * Returns accessibility props for a clickable non-interactive element.
 * Adds `role="button"`, `tabIndex={0}`, and `onKeyDown` that activates
 * the callback on Enter or Space (matching native <button> behavior).
 */
export function useClickableProps(onClick: () => void, prefetch?: () => void) {
  const timer = React.useRef<number | undefined>(undefined);
  const cancel = () => window.clearTimeout(timer.current);
  React.useEffect(() => cancel, []);

  // A quick pointer pass across a dense list should not load every route.
  const prepare = () => {
    if (!prefetch || !navigator.onLine) return;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (connection?.saveData) return;
    cancel();
    timer.current = window.setTimeout(prefetch, 120);
  };

  return {
    role: "button" as const,
    tabIndex: 0,
    onPointerEnter: (e: React.PointerEvent) => {
      if (e.pointerType === "mouse") prepare();
    },
    onPointerLeave: cancel,
    onPointerDown: cancel,
    onFocus: (e: React.FocusEvent) => {
      if (e.target === e.currentTarget && e.currentTarget.matches(":focus-visible")) prepare();
    },
    onBlur: cancel,
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter" || e.key === " ") {
        cancel();
        e.preventDefault();
        onClick();
      }
    },
  };
}
