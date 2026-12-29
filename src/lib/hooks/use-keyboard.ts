import { useEffect, useEffectEvent } from "react";

export function useKeyboardShortcut(
  predicate: (e: KeyboardEvent) => boolean,
  handler: () => void,
): void {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (predicate(event)) {
      event.preventDefault();
      handler();
    }
  });

  useEffect(() => {
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
}
