/**
 * Feature gate for sidebar scroll cues (C6).
 * The CSS `@supports` conditions in globals.css mirror these checks; keep them
 * in sync so a browser never takes one path in CSS and the other in JS.
 */

/** scrollytelling guide: the animation-range probe filters partial support. */
export function supportsScrollDrivenAnimations(): boolean {
  if (typeof window === "undefined" || typeof window.CSS?.supports !== "function") {
    return false;
  }
  return (
    window.CSS.supports("animation-timeline: scroll()") &&
    window.CSS.supports("animation-range: 0% 100%") &&
    // The CSS names the nav timeline and hoists it to the cue wrapper.
    window.CSS.supports("scroll-timeline-name: --sidebar-nav-scroll") &&
    window.CSS.supports("timeline-scope: --sidebar-nav-scroll")
  );
}
