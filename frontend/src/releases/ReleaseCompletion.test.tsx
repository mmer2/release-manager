import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { createQueryClient } from "../api/queryClient";
import type { components } from "../api/schema";
import { formatStepTime } from "../app/format";
import { server } from "../test/server";
import { useCompleteRelease } from "./api";
import { ReleaseCompletion } from "./ReleaseCompletion";

type Release = components["schemas"]["ReleaseOut"];

const release = (overrides: Partial<Release>): Release => ({
  version: "2524",
  branch: "2524",
  status: "in_progress",
  summary_md: "",
  pull_requests: [],
  components: [],
  destinations: [],
  status_reason: null,
  created_at: "2026-12-01T09:00:00Z",
  created_by: { id: "p-1", display_name: "Sam Ops" },
  owner: { id: "p-1", display_name: "Sam Ops" },
  updated_at: "2026-12-01T09:00:00Z",
  row_version: 3,
  completed_at: null,
  completed_by: null,
  can_complete: false,
  merge_check: "off",
  pr_detection: { enabled: false, repos: [], limit_reached: false },
  ...overrides,
});

/** The page owns the Mark complete write; this stands in for it. */
function Completion({
  release: r,
  canComplete,
  held,
}: {
  release: Release;
  canComplete: boolean;
  held: boolean;
}) {
  const complete = useCompleteRelease(r.version);
  return (
    <ReleaseCompletion
      release={r}
      complete={complete}
      canComplete={canComplete}
      held={held}
      onCompleted={() => undefined}
      onReload={() => undefined}
    />
  );
}

function show(r: Release, canComplete = true, held = false) {
  const client = createQueryClient();
  const ui = (next: Release) => (
    <QueryClientProvider client={client}>
      <Completion release={next} canComplete={canComplete} held={held} />
    </QueryClientProvider>
  );
  const view = render(ui(r));
  return { ...view, update: (next: Release) => view.rerender(ui(next)) };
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
        <Completion
          release={release({ status: "completed", completed_at: at })}
          canComplete
          held={false}
        />
      </QueryClientProvider>,
    );
    expect(container.textContent).toBe(`Completed ${formatStepTime(at)}.`);
  });

  it("drops a not-ready refusal once the release is ready again", async () => {
    server.use(
      http.post("/api/v1/releases/2524/complete", () =>
        HttpResponse.json(
          {
            error: {
              code: "not_ready",
              message: "Every destination must be done first.",
            },
          },
          { status: 409 },
        ),
      ),
    );
    const { update } = show(release({ can_complete: true }));
    await userEvent.click(screen.getByRole("button", { name: "Mark complete" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Every destination must be done first.",
    );

    // The refetch after the refusal: a step was reopened, so it is not ready.
    update(release({ can_complete: false }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Every destination must be done first.",
    );

    // That step is done again: the refusal no longer describes the release.
    update(release({ can_complete: true }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(screen.getByRole("button", { name: "Mark complete" })).toBeInTheDocument();
  });
});
