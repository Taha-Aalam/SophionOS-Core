// @vitest-environment jsdom
import { Profiler } from "react";
import { render } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import ProgressRing from "@/components/charts/progress-ring";

it("mounts a list of progress rings in one commit without probing the stylesheet", () => {
  const commit = vi.fn();
  const append = vi.spyOn(document.head, "appendChild");
  try {
    render(
      <Profiler id="rings" onRender={commit}>
        <ProgressRing percentage={30} />
        <ProgressRing percentage={80} />
      </Profiler>,
    );
    expect(append).not.toHaveBeenCalled();
    expect(commit).toHaveBeenCalledTimes(1);
  } finally {
    append.mockRestore();
  }
});
