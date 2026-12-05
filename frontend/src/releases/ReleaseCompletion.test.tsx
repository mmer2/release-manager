import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createQueryClient } from "../api/queryClient";
import type { components } from "../api/schema";
import { formatStepTime } from "../app/format";
import { ReleaseCompletion } from "./ReleaseCompletion";

type Release = components["schemas"]["ReleaseOut"];

const release = (overrides: Partial<Release>): Release => ({
  version: "2524",
  status: "in_progress",
  git_branch: "",
  summary_md: "",
  links: [],
  components: [],
  destinations: [],
  status_reason: null,
  created_at: "2026-12-01T09:00:00Z",
  created_by: { id: "p-1", display_name: "Sam Ops" },
  updated_at: "2026-12-01T09:00:00Z",
  row_version: 3,
  completed_at: null,
  completed_by: null,
  can_complete: false,
  ...overrides,
});

function show(r: Release, canComplete = true, held = false) {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <ReleaseCompletion
        release={r}
        canComplete={canComplete}
        held={held}
        onCompleted={() => undefined}
        onReload={() => undefined}
      />
    </QueryClientProvider>,
  );
}

describe("ReleaseCompletion", () => {
  it("says nothing until every destination is done", () => {
    const { container } = show(release({}));
    expect(container).toBeEmptyDOMElement();
    const planning = show(release({ status: "planning", can_complete: true }));
    expect(planning.container).toBeEmptyDOMElement();
  });

  it("waits for unsaved release edits before marking complete", () => {
    show(release({ can_complete: true }), true, true);
    const button = screen.getByRole("button", { name: "Mark complete" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAccessibleDescription("Save or cancel your changes first.");
  });

  it("says when it was completed, and by whom when known", () => {
    const at = "2026-12-04T22:14:00Z";
    const { container, rerender } = show(
      release({
        status: "completed",
        completed_at: at,
        completed_by: { id: "p-1", display_name: "Sam Ops" },
      }),
    );
    expect(container).toHaveTextContent(`Completed ${formatStepTime(at)} by Sam Ops.`);
    rerender(
      <QueryClientProvider client={createQueryClient()}>
        <ReleaseCompletion
          release={release({ status: "completed", completed_at: at })}
          canComplete
          held={false}
          onCompleted={() => undefined}
          onReload={() => undefined}
        />
      </QueryClientProvider>,
    );
    expect(container.textContent).toBe(`Completed ${formatStepTime(at)}.`);
  });
});
