import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import type { components } from "../api/schema";
import { renderWithProviders } from "../test/render";
import { meFixture, server } from "../test/server";
import { ReleasePage } from "./ReleasePage";
import { readinessFlags } from "./ReleaseReadiness";

type Release = components["schemas"]["ReleaseOut"];
type PullRequest = Release["pull_requests"][number];

const BASE = "/api/v1/releases/2523";
const HELD = "Save or cancel your changes first.";
const manager = { ...meFixture, permissions: ["view", "manage_releases"] };
const contributor = {
  ...meFixture,
  role: "contributor",
  permissions: ["view", "add_release_components", "update_steps"],
};
const reader = { ...meFixture, role: "reader", permissions: ["view"] };
const person = { id: meFixture.id, display_name: "Dev Admin" };

const prs = (...statuses: PullRequest["status"][]): PullRequest[] =>
  statuses.map((status, i) => ({
    id: `pr-${i}`,
    owner: "example-org",
    repo: "core",
    number: 100 + i,
    url: `https://github.com/example-org/core/pull/${100 + i}`,
    status,
    merged_at: null,
    source: "manual",
  }));

/** Nothing to flag: a component, a destination and no PRs. */
const prepared = (overrides: Partial<Release> = {}): Release => ({
  version: "2523",
  branch: "2523",
  status: "planning",
  summary_md: "",
  pull_requests: [],
  components: [
    {
      id: "e1",
      component: {
        id: "c-1",
        name: "Billing API",
        deployment_method: "bamboo",
        team: "",
        is_active: true,
      },
      added_by: person,
      added_at: "2026-11-20T10:00:00Z",
      all_destinations: true,
      destinations: [],
    },
  ],
  destinations: [
    {
      id: "rd-eu",
      destination: { id: "d-eu", name: "Europe", code: "EU", is_active: true },
      planned_on: null,
      row_version: 1,
      status: "not_started",
      done_count: 0,
      total_count: 1,
      started_at: null,
      completed_at: null,
      has_started: false,
      deploys: [],
    } as unknown as Release["destinations"][number],
  ],
  status_reason: null,
  created_at: "2026-11-18T09:00:00Z",
  created_by: person,
  owner: person,
  updated_at: "2026-11-18T09:00:00Z",
  row_version: 3,
  completed_at: null,
  completed_by: null,
  can_complete: false,
  merge_check: "on",
  pr_detection: { enabled: false, repos: [], limit_reached: false },
  ...overrides,
});

/** Serves the release and both moves, as the server does them. */
function serve(me: object, initial: Release) {
  const state = { release: initial, posts: [] as { path: string; body: unknown }[] };
  const move = (path: "ready" | "planning") =>
    http.post(`${BASE}/${path}`, async ({ request }) => {
      state.posts.push({ path, body: await request.json() });
      state.release = {
        ...state.release,
        status: path,
        row_version: state.release.row_version + 1,
      };
      return HttpResponse.json(state.release);
    });
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json(me)),
    http.get(BASE, () => HttpResponse.json(state.release)),
    http.get("/api/v1/destinations", () => HttpResponse.json([])),
    http.get("/api/v1/releases/owner-candidates", () => HttpResponse.json([person])),
    move("ready"),
    move("planning"),
  );
  return state;
}

const refuse = (path: string, code: string, message: string, before?: () => void) =>
  server.use(
    http.post(`${BASE}/${path}`, () => {
      before?.();
      return HttpResponse.json({ error: { code, message } }, { status: 409 });
    }),
  );

async function open() {
  const view = renderWithProviders(
    <Routes>
      <Route path="/releases/:version" element={<ReleasePage />} />
    </Routes>,
    "/releases/2523",
  );
  await title();
  return view;
}
const title = () => screen.findByRole("heading", { level: 1, name: "Release 2523" });
const button = (name: string) => screen.getByRole("button", { name });
const noButton = (name: string) =>
  expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
const panel = () => screen.queryByRole("region", { name: "Mark ready" });
const pill = () => document.querySelector(".release-status");
/** The page's own refresh, without waiting for its interval. */
const refresh = (view: Awaited<ReturnType<typeof open>>) =>
  act(() => view.client.invalidateQueries());

describe("readinessFlags", () => {
  it("has nothing to say about a prepared release", () => {
    expect(readinessFlags(prepared({ pull_requests: prs("merged") }))).toEqual([]);
  });

  it("lists what is missing, in order", () => {
    expect(
      readinessFlags(
        prepared({
          components: [],
          destinations: [],
          pull_requests: prs("open", "closed"),
        }),
      ),
    ).toEqual([
      "No components have been added.",
      "No destinations have been added.",
      "2 PRs aren't merged.",
    ]);
  });

  it("counts only PRs GitHub reports as not merged", () => {
    const flags = (...statuses: PullRequest["status"][]) =>
      readinessFlags(prepared({ pull_requests: prs(...statuses) }));
    expect(flags("unknown", null, "merged")).toEqual([]);
    expect(flags("closed", "unknown", null, "merged")).toEqual(["1 PR isn't merged."]);
    expect(flags("open", "closed", null)).toEqual(["2 PRs aren't merged."]);
  });
});

describe("readinessFlags without a GitHub token", () => {
  it("says nothing about PRs, whose stored statuses are no longer checked or shown", () => {
    const flags = (merge_check: Release["merge_check"]) =>
      readinessFlags(prepared({ merge_check, pull_requests: prs("open") }));
    expect(flags("off")).toEqual([]);
    // Stalled still shows the last known statuses on the page, so they count.
    expect(flags("stalled")).toEqual(["1 PR isn't merged."]);
  });
});

describe("Marking a release ready", () => {
  it("offers Mark ready in Planning to those who manage releases", async () => {
    serve(manager, prepared());
    await open();
    expect(button("Mark ready")).toHaveClass("btn-primary");
    expect(button("Edit release")).toHaveClass("btn-quiet");
    noButton("Back to planning");
  });

  it.each([
    ["contributor", contributor],
    ["reader", reader],
  ])("offers a %s neither move", async (_role, me) => {
    const state = serve(me, prepared());
    const view = await open();
    noButton("Mark ready");
    state.release = prepared({ status: "ready" });
    await refresh(view);
    await waitFor(() => expect(pill()).toHaveTextContent("Ready"));
    noButton("Back to planning");
  });

  it("offers only Back to planning once ready", async () => {
    serve(manager, prepared({ status: "ready" }));
    await open();
    expect(button("Back to planning")).toHaveClass("btn-quiet");
    noButton("Mark ready");
  });

  it.each(["completed", "cancelled"] as const)(
    "offers neither move when %s",
    async (status) => {
      serve(manager, prepared({ status }));
      await open();
      noButton("Mark ready");
      noButton("Back to planning");
    },
  );

  it("marks a prepared release ready in one click", async () => {
    const state = serve(manager, prepared());
    await open();
    expect(button("Mark ready")).not.toHaveAttribute("aria-expanded");
    await userEvent.click(button("Mark ready"));

    expect(await screen.findByText("Release marked ready.")).toHaveAttribute(
      "role",
      "status",
    );
    expect(state.posts).toEqual([{ path: "ready", body: { row_version: 3 } }]);
    await waitFor(async () => expect(await title()).toHaveFocus());
    expect(pill()).toHaveTextContent("Ready");
  });

  it("closes an open Edit release form for good", async () => {
    const state = serve(manager, prepared());
    const view = await open();
    await userEvent.click(button("Edit release"));
    await userEvent.click(button("Mark ready"));
    await screen.findByText("Release marked ready.");
    expect(screen.queryByRole("form", { name: "Edit release" })).not.toBeInTheDocument();
    // Going back to planning later doesn't reopen it by itself.
    state.release = prepared({ row_version: 5 });
    await refresh(view);
    await waitFor(() => expect(button("Edit release")).toBeInTheDocument());
    expect(screen.queryByRole("form", { name: "Edit release" })).not.toBeInTheDocument();
  });

  it("says when marking ready puts a paused release back in progress", async () => {
    const state = serve(manager, prepared());
    server.use(
      http.post(`${BASE}/ready`, () => {
        state.release = prepared({ status: "in_progress", row_version: 4 });
        return HttpResponse.json(state.release);
      }),
    );
    await open();
    await userEvent.click(button("Mark ready"));
    expect(
      await screen.findByText("Release marked ready. It's in progress again."),
    ).toHaveAttribute("role", "status");
    expect(pill()).toHaveTextContent("In progress");
  });

  it("moves back to planning at once, with no reason asked", async () => {
    const state = serve(manager, prepared({ status: "ready" }));
    await open();
    await userEvent.click(button("Back to planning"));

    expect(await screen.findByText("Release moved back to planning.")).toHaveAttribute(
      "role",
      "status",
    );
    expect(state.posts).toEqual([{ path: "planning", body: { row_version: 3 } }]);
    await waitFor(async () => expect(await title()).toHaveFocus());
    expect(pill()).toHaveTextContent("Planning");
  });

  it("shows what is missing first, and marks ready from there", async () => {
    const state = serve(manager, prepared({ components: [], destinations: [] }));
    await open();
    expect(button("Mark ready")).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(button("Mark ready"));

    expect(state.posts).toEqual([]);
    const shown = panel()!;
    expect(
      within(shown)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["No components have been added.", "No destinations have been added."]);
    const head = screen.getAllByRole("button", { name: "Mark ready" })[0];
    expect(shown).not.toContainElement(head);
    expect(head).toHaveAttribute("aria-expanded", "true");
    const notYet = within(shown).getByRole("button", { name: "Not yet" });
    expect(notYet).toHaveFocus();
    expect(notYet).toHaveAccessibleDescription(/No components have been added\./);

    await userEvent.click(within(shown).getByRole("button", { name: "Mark ready" }));
    await screen.findByText("Release marked ready.");
    expect(state.posts).toEqual([{ path: "ready", body: { row_version: 3 } }]);
    expect(panel()).not.toBeInTheDocument();
    await waitFor(async () => expect(await title()).toHaveFocus());
  });

  it.each([
    ["Not yet", () => userEvent.click(button("Not yet"))],
    ["Escape", () => userEvent.keyboard("{Escape}")],
  ])("%s closes the panel and returns to the button", async (_name, dismiss) => {
    const state = serve(manager, prepared({ components: [] }));
    await open();
    await userEvent.click(button("Mark ready"));
    await dismiss();

    expect(panel()).not.toBeInTheDocument();
    expect(button("Mark ready")).toHaveFocus();
    expect(state.posts).toEqual([]);
  });

  it("closes the panel when its last flag clears, keeping focus on the page", async () => {
    const state = serve(manager, prepared({ components: [] }));
    const view = await open();
    await userEvent.click(button("Mark ready"));
    expect(button("Not yet")).toHaveFocus();

    state.release = prepared();
    await refresh(view);

    await waitFor(() => expect(panel()).not.toBeInTheDocument());
    await waitFor(() => expect(button("Mark ready")).toHaveFocus());
    // A flag that comes back later doesn't reopen it by itself.
    state.release = prepared({ components: [] });
    await refresh(view);
    await waitFor(() =>
      expect(button("Mark ready")).toHaveAttribute("aria-expanded", "false"),
    );
  });

  it("closes the panel when someone else marks it ready, landing on the title", async () => {
    const state = serve(manager, prepared({ components: [] }));
    const view = await open();
    await userEvent.click(button("Mark ready"));

    state.release = prepared({ components: [], status: "ready" });
    await refresh(view);

    await waitFor(() => expect(panel()).not.toBeInTheDocument());
    await waitFor(async () => expect(await title()).toHaveFocus());
  });

  it("swaps with Edit release, one panel at a time", async () => {
    serve(manager, prepared({ components: [] }));
    await open();
    await userEvent.click(button("Edit release"));
    await userEvent.click(button("Mark ready"));
    expect(panel()).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Edit release" })).not.toBeInTheDocument();

    await userEvent.click(button("Edit release"));
    expect(panel()).not.toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Edit release" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Summary" })).toHaveFocus();
  });

  it("holds Mark ready while Edit release has changes", async () => {
    const state = serve(manager, prepared());
    await open();
    await userEvent.click(button("Edit release"));
    await userEvent.type(screen.getByRole("textbox", { name: "Summary" }), "Draft");

    expect(button("Mark ready")).toHaveAttribute("aria-disabled", "true");
    expect(button("Mark ready")).toHaveAccessibleDescription(HELD);
    await userEvent.click(button("Mark ready"));
    expect(state.posts).toEqual([]);
    expect(screen.getByRole("form", { name: "Edit release" })).toBeInTheDocument();
  });

  it.each([
    [
      "a PR",
      async () => {
        await userEvent.click(button("Edit PRs"));
        await userEvent.click(button("Add PR"));
        await userEvent.type(
          screen.getByRole("textbox", { name: "Pull request link" }),
          "https://",
        );
      },
    ],
    [
      "a component",
      async () => {
        await userEvent.click(button("Edit components"));
        await userEvent.selectOptions(
          await screen.findByRole("combobox", { name: "Component" }),
          await screen.findByRole("option", { name: "Ledger" }),
        );
      },
    ],
    [
      "a destination",
      async () => {
        await userEvent.click(button("Edit destinations"));
        await userEvent.click(button("Add destination"));
        await userEvent.selectOptions(
          await screen.findByRole("combobox", { name: "Destination" }),
          await screen.findByRole("option", { name: /Asia/ }),
        );
      },
    ],
  ])("holds Mark ready while %s is unsaved", async (_name, draft) => {
    const state = serve(
      { ...manager, permissions: [...manager.permissions, "add_release_components"] },
      prepared(),
    );
    server.use(
      http.get("/api/v1/destinations", () =>
        HttpResponse.json([
          { id: "d-as", name: "Asia", code: "AS", is_active: true, row_version: 1 },
        ]),
      ),
      http.get("/api/v1/components", () =>
        HttpResponse.json([
          {
            id: "c-2",
            name: "Ledger",
            description: "",
            deployment_method: "bamboo",
            team: "",
            is_active: true,
            deployment_order: null,
            row_version: 1,
          },
        ]),
      ),
    );
    await open();
    await draft();
    expect(button("Mark ready")).toHaveAttribute("aria-disabled", "true");
    expect(button("Mark ready")).toHaveAccessibleDescription(HELD);
    await userEvent.click(button("Mark ready"));
    expect(state.posts).toEqual([]);
  });

  it("keeps the refusal after the button goes", async () => {
    const state = serve(manager, prepared());
    refuse(
      "ready",
      "invalid_transition",
      "Only a release in planning can be marked ready.",
      () => {
        state.release = prepared({ status: "ready", row_version: 4 });
      },
    );
    await open();
    await userEvent.click(button("Mark ready"));

    await waitFor(() => expect(pill()).toHaveTextContent("Ready"));
    noButton("Mark ready");
    const message = within(screen.getByRole("alert")).getByText(
      "Only a release in planning can be marked ready.",
    );
    expect(message).toHaveFocus();
  });

  it("lets a refusal be dismissed, so it doesn't sit there all night", async () => {
    const state = serve(manager, prepared());
    const message = "Only a release in planning can be marked ready.";
    refuse("ready", "invalid_transition", message, () => {
      state.release = prepared({ status: "in_progress" });
    });
    await open();
    await userEvent.click(button("Mark ready"));
    await waitFor(() => expect(pill()).toHaveTextContent("In progress"));
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(message);

    await userEvent.click(within(alert).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await waitFor(async () => expect(await title()).toHaveFocus());
  });

  it("drops a refusal that no longer holds", async () => {
    const state = serve(manager, prepared());
    refuse(
      "ready",
      "invalid_transition",
      "Only a release in planning can be marked ready.",
      () => {
        state.release = prepared({ status: "ready", row_version: 4 });
      },
    );
    const view = await open();
    await userEvent.click(button("Mark ready"));
    await screen.findByRole("alert");

    state.release = prepared({ row_version: 5 });
    await refresh(view);
    await waitFor(() => expect(pill()).toHaveTextContent("Planning"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("offers Reload on a stale refusal", async () => {
    const state = serve(manager, prepared());
    const message = "This release was changed by someone else. Reload and try again.";
    refuse("ready", "stale_row_version", message);
    await open();
    await userEvent.click(button("Mark ready"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(message);

    state.release = prepared({ branch: "2523-hotfix", row_version: 9 });
    await userEvent.click(within(alert).getByRole("button", { name: "Reload" }));
    expect(
      await screen.findByText("2523-hotfix", { selector: ".release-branch" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("A locked release", () => {
  const lockLine = () => document.querySelector(".release-locked");
  const pausePanel = () => screen.queryByRole("region", { name: "Back to planning" });
  const words = { ready: "ready", in_progress: "in progress" } as const;
  const EDITS = [
    "Edit release",
    "Edit components",
    "Edit destinations",
    "Edit PRs",
  ] as const;

  it.each(["ready", "in_progress"] as const)(
    "hides every edit button and says why when %s",
    async (status) => {
      serve(manager, prepared({ status }));
      await open();
      EDITS.forEach(noButton);
      expect(button("Back to planning")).toHaveClass("btn-quiet");
      expect(button("Cancel release")).toBeInTheDocument();
      expect(lockLine()).toHaveTextContent(
        `This release is ${words[status]}. Move it back to planning to change it.`,
      );
    },
  );

  it.each(["ready", "in_progress"] as const)(
    "tells a contributor who can open it when %s",
    async (status) => {
      serve(contributor, prepared({ status }));
      await open();
      EDITS.forEach(noButton);
      noButton("Back to planning");
      expect(lockLine()).toHaveTextContent(
        `This release is ${words[status]}. A Release Admin can move it back to planning to change it.`,
      );
    },
  );

  it.each([
    ["a reader", reader, "ready"],
    ["planning", manager, "planning"],
    ["completed", manager, "completed"],
    ["cancelled", manager, "cancelled"],
  ] as const)("has no such line for %s", async (_name, me, status) => {
    serve(me, prepared({ status }));
    await open();
    expect(lockLine()).toBeNull();
  });

  it("asks before pausing a release in progress", async () => {
    const state = serve(manager, prepared({ status: "in_progress" }));
    await open();
    expect(button("Back to planning")).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(button("Back to planning"));

    const shown = pausePanel()!;
    const text =
      "Steps can't be recorded until this release is marked ready again. Steps already recorded are kept.";
    expect(within(shown).getByText(text)).toBeInTheDocument();
    const notYet = within(shown).getByRole("button", { name: "Not yet" });
    expect(notYet).toHaveFocus();
    expect(notYet).toHaveAccessibleDescription(text);
    expect(state.posts).toEqual([]);

    await userEvent.click(
      within(shown).getByRole("button", { name: "Back to planning" }),
    );
    expect(
      await screen.findByText("Release moved back to planning."),
    ).toBeInTheDocument();
    expect(state.posts).toEqual([{ path: "planning", body: { row_version: 3 } }]);
    expect(pausePanel()).not.toBeInTheDocument();
    await waitFor(async () => expect(await title()).toHaveFocus());
  });

  it.each([
    ["Not yet", () => userEvent.click(button("Not yet"))],
    ["Escape", () => userEvent.keyboard("{Escape}")],
  ])("%s keeps it in progress", async (_name, dismiss) => {
    const state = serve(manager, prepared({ status: "in_progress" }));
    await open();
    await userEvent.click(button("Back to planning"));
    await dismiss();
    expect(pausePanel()).not.toBeInTheDocument();
    expect(button("Back to planning")).toHaveFocus();
    expect(state.posts).toEqual([]);
  });

  it("drops the question when the release completes meanwhile", async () => {
    const state = serve(manager, prepared({ status: "in_progress" }));
    const view = await open();
    await userEvent.click(button("Back to planning"));
    state.release = prepared({ status: "completed" });
    await refresh(view);
    await waitFor(() => expect(pausePanel()).not.toBeInTheDocument());
    await waitFor(async () => expect(await title()).toHaveFocus());
  });

  it.each([
    ["the Edit release form", "Edit release"],
    ["a section's tools", "Edit components"],
  ])("moves focus out of %s when someone else marks it ready", async (_name, opener) => {
    const state = serve(
      { ...manager, permissions: [...manager.permissions, "add_release_components"] },
      prepared(),
    );
    const view = await open();
    await userEvent.click(button(opener));
    if (opener === "Edit components") button("Done editing components").focus();
    else expect(screen.getByRole("textbox", { name: "Summary" })).toHaveFocus();

    state.release = prepared({ status: "ready", row_version: 4 });
    await refresh(view);

    await waitFor(() => expect(pill()).toHaveTextContent("Ready"));
    expect(screen.queryByRole("form", { name: "Edit release" })).not.toBeInTheDocument();
    await waitFor(async () => expect(await title()).toHaveFocus());
  });
});
