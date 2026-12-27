import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import type { components } from "../api/schema";
import { App } from "../app/App";
import { formatPlannedDate, formatStepTime } from "../app/format";
import { renderWithProviders } from "../test/render";
import { meFixture, server } from "../test/server";
import { ReleasePage } from "./ReleasePage";

type Release = components["schemas"]["ReleaseOut"];
type Entry = components["schemas"]["ReleaseComponentOut"];
type CatalogueComponent = components["schemas"]["ComponentOut"];
type AuditEvent = components["schemas"]["HistoryEventOut"];

const ADMIN_ID = meFixture.id;
const CONTRIBUTOR_ID = "5d6c1b0e-1111-4c22-9a33-444455556666";
const LEAD_ID = "7e7e7e7e-2222-4c22-9a33-777788889999";

const admin = {
  ...meFixture,
  permissions: [
    "view",
    "manage_releases",
    "reopen_releases",
    "add_release_components",
    "edit_any_release_component",
  ],
};
const contributor = {
  ...meFixture,
  id: CONTRIBUTOR_ID,
  display_name: "Cara Contributor",
  role: "contributor",
  permissions: ["view", "add_release_components"],
};
const reader = { ...meFixture, role: "reader", permissions: ["view"] };

const person = (id: string, display_name: string) => ({ id, display_name });

const entry = (
  id: string,
  name: string,
  addedBy: { id: string; display_name: string },
  isActive = true,
): Entry => ({
  id,
  component: {
    id: `c-${id}`,
    name,
    deployment_method: "bamboo",
    team: "",
    is_active: isActive,
  },
  added_by: addedBy,
  added_at: "2026-11-20T10:00:00Z",
  all_destinations: true,
  destinations: [],
});

const baseRelease = (overrides: Partial<Release> = {}): Release => ({
  version: "2523",
  branch: "2523",
  status: "planning",
  summary_md: "Ships the **billing** fixes.",
  pull_requests: [
    {
      id: "p1",
      owner: "example-org",
      repo: "core",
      number: 11057,
      url: "https://github.com/example-org/core/pull/11057",
      status: null,
      merged_at: null,
      source: "manual",
    },
    {
      id: "p2",
      owner: "example-org",
      repo: "secrets",
      number: 217,
      url: "https://github.com/example-org/secrets/pull/217",
      status: null,
      merged_at: null,
      source: "manual",
    },
  ],
  components: [
    entry("e1", "Billing API", person(CONTRIBUTOR_ID, "Cara Contributor")),
    entry("e2", "Legacy Reports", person(LEAD_ID, "Lee Lead"), false),
    entry("e3", "Search", person(LEAD_ID, "Lee Lead")),
    entry("e4", "Web App", person(ADMIN_ID, "Dev Admin")),
  ],
  destinations: [],
  status_reason: null,
  created_at: "2026-11-18T09:00:00Z",
  created_by: person(ADMIN_ID, "Dev Admin"),
  owner: person(ADMIN_ID, "Dev Admin"),
  updated_at: "2026-11-18T09:00:00Z",
  row_version: 3,
  completed_at: null,
  completed_by: null,
  can_complete: false,
  merge_check: "off",
  pr_detection: { enabled: false, repos: [], limit_reached: false },
  ...overrides,
});

const catalogueItem = (
  id: string,
  name: string,
  is_active = true,
): CatalogueComponent => ({
  id,
  name,
  description: "",
  deployment_method: "bamboo",
  team: "",
  github_repo: "",
  deployment_order: null,
  is_active,
  row_version: 1,
  created_at: "2026-10-01T09:00:00Z",
});

const apiError = (status: number, code: string, message: string, fields?: object[]) =>
  HttpResponse.json({ error: { code, message, fields } }, { status });

const BASE = "/api/v1/releases/2523";

// Active Admins and Release Admins, in name order.
const ownerCandidates = [person("u-ana", "Ana Ruiz"), person(ADMIN_ID, "Dev Admin")];
const OWNER_MESSAGE = "Choose an active Admin or Release Admin.";

/** Serves PATCH like the server: applies what was sent and bumps the row version. */
function acceptPatch(state: ReturnType<typeof serveRelease>) {
  server.use(
    http.patch(BASE, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      state.bodies.push({ path: "patch", body });
      const owner = ownerCandidates.find((c) => c.id === body.owner_id);
      state.release = {
        ...state.release,
        ...(typeof body.summary_md === "string" ? { summary_md: body.summary_md } : {}),
        ...(owner ? { owner } : {}),
        row_version: state.release.row_version + 1,
      };
      return HttpResponse.json(state.release);
    }),
  );
}

/** A release the handlers read and write, so the page sees its own writes after a refetch. */
function serveRelease(me: object, initial: Release = baseRelease()) {
  const state = { release: initial, bodies: [] as { path: string; body: unknown }[] };
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json(me)),
    http.get(BASE, () => HttpResponse.json(state.release)),
    http.get("/api/v1/destinations", () => HttpResponse.json([])),
    http.get("/api/v1/releases/owner-candidates", () =>
      HttpResponse.json(ownerCandidates),
    ),
  );
  return state;
}

function renderPage(path = "/releases/2523") {
  return renderWithProviders(
    <Routes>
      <Route path="/releases/:version" element={<ReleasePage />} />
    </Routes>,
    path,
  );
}

const region = (name: string) => screen.getByRole("region", { name });
/** The page's one notice line: always present, so assistive tech hears every message. */
async function expectNotice(text: string) {
  const el = await screen.findByText(text);
  expect(el).toHaveAttribute("role", "status");
}

async function loaded() {
  await screen.findByRole("heading", { level: 1, name: "Release 2523" });
}

/** Sections show their content only; their tools appear once Edit is pressed. */
async function editSection(...nouns: ("components" | "destinations" | "PRs")[]) {
  for (const noun of nouns) {
    await userEvent.click(await screen.findByRole("button", { name: `Edit ${noun}` }));
  }
}

describe("ReleasePage", () => {
  it("shows overview with rendered summary", async () => {
    serveRelease(admin);
    renderPage();
    await loaded();

    expect(screen.getByText("Planning")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("tab", { name: "History" })).toHaveAttribute(
      "aria-selected",
      "false",
    );

    const summary = region("Summary");
    expect(within(summary).getByText("billing").tagName).toBe("STRONG");

    const list = within(region("Components")).getAllByRole("listitem");
    expect(list.map((li) => li.querySelector(".entry-name")?.textContent)).toEqual([
      "Billing API",
      "Legacy Reports (archived)",
      "Search",
      "Web App",
    ]);
    expect(list[0]).toHaveTextContent(/Added by Cara Contributor · /);
  });

  it("leads a component's meta line with its team", async () => {
    const withTeam = entry("e9", "Billing API", person(LEAD_ID, "Lee Lead"));
    withTeam.component.team = "Payments";
    serveRelease(admin, baseRelease({ components: [withTeam] }));
    renderPage();
    await loaded();
    const meta = within(region("Components"))
      .getByRole("listitem")
      .querySelector(".entry-meta")?.textContent;
    expect(meta).toMatch(/^Payments · Added by Lee Lead · /);
  });

  it("leaves the team out when the component has none", async () => {
    serveRelease(
      admin,
      baseRelease({
        components: [entry("e9", "Billing API", person(LEAD_ID, "Lee Lead"))],
      }),
    );
    renderPage();
    await loaded();
    const meta = within(region("Components"))
      .getByRole("listitem")
      .querySelector(".entry-meta")?.textContent;
    expect(meta).toMatch(/^Added by Lee Lead · /);
  });

  it("renders the summary safely", async () => {
    serveRelease(
      admin,
      baseRelease({ summary_md: "See [this](javascript:alert(1)) and <b>bold</b>." }),
    );
    renderPage();
    await loaded();
    const summary = region("Summary");
    expect(within(summary).queryByRole("link")).not.toBeInTheDocument();
    expect(summary.querySelector("b")).toBeNull();
  });

  const checkedPrs = (): Release["pull_requests"] =>
    (
      [
        [1, "merged", "2026-12-18T01:02:03Z"],
        [2, "open", null],
        [3, "closed", null],
        [4, "unknown", null],
        [5, null, null],
      ] as const
    ).map(([n, status, merged_at]) => ({
      id: `pr-${n}`,
      owner: "example-org",
      repo: "core",
      number: n,
      url: `https://github.com/example-org/core/pull/${n}`,
      status,
      merged_at,
      source: "manual" as const,
    }));

  it("shows each PR's merge status", async () => {
    serveRelease(admin, {
      ...baseRelease(),
      merge_check: "on",
      pull_requests: checkedPrs(),
    });
    renderPage();
    await loaded();
    const rows = within(region("PRs")).getAllByRole("listitem");
    const pill = (row: HTMLElement) => row.querySelector(".status-pill");
    expect(rows.map((row) => pill(row)?.textContent ?? null)).toEqual([
      "Merged",
      "Open",
      "Closed",
      "Can't check",
      null,
    ]);
    expect(rows.map((row) => pill(row)?.getAttribute("data-tone") ?? null)).toEqual([
      "success",
      "neutral",
      "warning",
      "quiet",
      null,
    ]);
    expect(pill(rows[0])?.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(pill(rows[3])).toHaveAttribute(
      "title",
      "GitHub couldn't find this PR, or the token can't see it.",
    );
    // Status leads the row, as on Destinations; an unchecked PR keeps the slot so names align.
    for (const row of rows) {
      const lead = row.querySelector(".pr-body")?.firstElementChild;
      expect(lead).toHaveClass("pr-status-slot");
      expect(lead?.nextElementSibling).toHaveClass("pr-name");
    }
    expect(rows[4].querySelector(".pr-status-slot")).toBeEmptyDOMElement();
    // The link's name stays the PR; the status is read as its own word.
    expect(within(rows[0]).getByRole("link", { name: "core #1" })).toBeInTheDocument();
    expect(region("PRs")).not.toHaveTextContent("Merge status isn't updating");
  });

  it("hides merge status without a GitHub token", async () => {
    serveRelease(admin, {
      ...baseRelease(),
      merge_check: "off",
      pull_requests: checkedPrs(),
    });
    renderPage();
    await loaded();
    expect(region("PRs").querySelector(".status-pill")).toBeNull();
    // No token, no status column: the name leads, as before merge checks existed.
    expect(region("PRs").querySelector(".pr-status-slot")).toBeNull();
  });

  it("says when merge status isn't updating", async () => {
    serveRelease(admin, {
      ...baseRelease(),
      merge_check: "stalled",
      pull_requests: checkedPrs(),
    });
    renderPage();
    await loaded();
    const prs = region("PRs");
    expect(prs.querySelectorAll(".status-pill")).toHaveLength(4);
    expect(
      within(prs).getByText(
        "Merge status isn't updating: the GitHub token needs replacing.",
      ),
    ).toBeInTheDocument();
  });

  it("shows the release's PRs", async () => {
    serveRelease(admin);
    renderPage();
    await loaded();
    const prs = region("PRs");
    const core = within(prs).getByRole("link", { name: "core #11057" });
    expect(core).toHaveAttribute(
      "href",
      "https://github.com/example-org/core/pull/11057",
    );
    expect(core).toHaveAttribute("target", "_blank");
    expect(core).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(prs).getByRole("link", { name: "secrets #217" })).toHaveAttribute(
      "href",
      "https://github.com/example-org/secrets/pull/217",
    );
    const rows = within(prs).getAllByRole("listitem");
    expect(rows.map((li) => li.querySelector(".entry-meta")?.textContent)).toEqual([
      "example-org",
      "example-org",
    ]);
    for (const row of rows) {
      expect(row.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    }
  });

  it("says when a release has no PRs", async () => {
    serveRelease(admin, baseRelease({ pull_requests: [] }));
    renderPage();
    await loaded();
    expect(within(region("PRs")).getByText("No PRs yet.")).toBeInTheDocument();
  });

  describe("detected PRs", () => {
    const detectedPr = (n: number): Release["pull_requests"][number] => ({
      id: `d${n}`,
      owner: "example-org",
      repo: "example-repo",
      number: n,
      url: `https://github.com/example-org/example-repo/pull/${n}`,
      status: null,
      merged_at: null,
      source: "detected",
    });
    const detecting = (overrides: Partial<Release> = {}) =>
      baseRelease({
        branch: "2701",
        pull_requests: [detectedPr(12), detectedPr(13)],
        pr_detection: {
          enabled: true,
          limit_reached: false,
          repos: [
            {
              owner: "example-org",
              repo: "example-repo",
              result: "ok",
              scanned_at: "2026-12-18T10:00:00Z",
              always_check: false,
            },
          ],
        },
        ...overrides,
      });

    it("marks a found PR and offers Remove but not Edit", async () => {
      const state = serveRelease(admin, detecting());
      server.use(
        http.delete(`${BASE}/pull-requests/d12`, () => {
          state.release = {
            ...state.release,
            pull_requests: state.release.pull_requests.filter((p) => p.id !== "d12"),
          };
          return new HttpResponse(null, { status: 204 });
        }),
        http.delete(`${BASE}/pull-requests/d13`, () => {
          state.release = { ...state.release, pull_requests: [] };
          return new HttpResponse(null, { status: 204 });
        }),
      );
      renderPage();
      await loaded();
      const prs = region("PRs");
      const rows = within(prs).getAllByRole("listitem");
      expect(rows[0].querySelector(".entry-meta")).toHaveTextContent(
        "example-org · found on GitHub",
      );
      await editSection("PRs");
      expect(
        within(prs).queryByRole("button", { name: "Edit example-repo #12" }),
      ).not.toBeInTheDocument();

      await userEvent.click(
        within(prs).getByRole("button", { name: "Remove example-repo #12" }),
      );
      const strip = within(prs).getByRole("group", { name: "Remove example-repo #12" });
      expect(strip).toHaveTextContent("It won't be added again.");
      await userEvent.click(within(strip).getByRole("button", { name: "Remove" }));
      await expectNotice("PR removed.");
      await waitFor(() =>
        expect(
          within(prs).getByRole("button", { name: "Remove example-repo #13" }),
        ).toHaveFocus(),
      );

      await userEvent.click(
        within(prs).getByRole("button", { name: "Remove example-repo #13" }),
      );
      const last = within(prs).getByRole("group", { name: "Remove example-repo #13" });
      await userEvent.click(within(last).getByRole("button", { name: "Remove" }));
      await waitFor(() =>
        expect(within(prs).getByRole("button", { name: "Add PR" })).toHaveFocus(),
      );
    });

    it("says which repos can't be checked and when the limit was hit", async () => {
      const base = detecting();
      serveRelease(
        admin,
        detecting({
          pr_detection: {
            enabled: true,
            limit_reached: true,
            repos: [
              ...base.pr_detection.repos,
              {
                owner: "example-org",
                repo: "secrets",
                result: "unknown",
                scanned_at: "2026-12-18T10:00:00Z",
                always_check: true,
              },
            ],
          },
        }),
      );
      renderPage();
      await loaded();
      const prs = region("PRs");
      expect(
        within(prs).getByText(
          "Can't check example-org/secrets: GitHub couldn't find it, or the token can't see it.",
        ),
      ).toBeInTheDocument();
      expect(prs).not.toHaveTextContent("Can't check example-org/example-repo");
      expect(
        within(prs).getByText(
          "Some PRs weren't added: a release can have at most 20 PRs.",
        ),
      ).toBeInTheDocument();
    });

    it("puts the can't-check and limit lines after the list", async () => {
      const base = detecting();
      serveRelease(
        admin,
        detecting({
          pr_detection: {
            enabled: true,
            limit_reached: true,
            repos: [
              ...base.pr_detection.repos,
              {
                owner: "example-org",
                repo: "secrets",
                result: "unknown",
                scanned_at: "2026-12-18T10:00:00Z",
                always_check: true,
              },
            ],
          },
        }),
      );
      renderPage();
      await loaded();
      const prs = region("PRs");
      const list = prs.querySelector(".entry-list") as HTMLElement;
      const cant = within(prs).getByText(/Can't check example-org\/secrets/);
      const limit = within(prs).getByText(/at most 20 PRs/);
      for (const line of [cant, limit]) {
        expect(
          list.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy();
      }
    });

    it("drops the can't-check and limit lines when detection isn't running", async () => {
      serveRelease(
        admin,
        detecting({
          pr_detection: {
            enabled: false,
            limit_reached: true,
            repos: [
              {
                owner: "example-org",
                repo: "secrets",
                result: "unknown",
                scanned_at: "2026-12-18T10:00:00Z",
                always_check: true,
              },
            ],
          },
        }),
      );
      renderPage();
      await loaded();
      const prs = region("PRs");
      expect(prs).not.toHaveTextContent("Can't check example-org/secrets");
      expect(prs).not.toHaveTextContent("at most 20 PRs");
    });

    it("says the token needs replacing when it failed and nothing is found yet", async () => {
      serveRelease(
        admin,
        detecting({
          merge_check: "stalled",
          pull_requests: [],
          pr_detection: {
            enabled: false,
            limit_reached: false,
            repos: detecting().pr_detection.repos,
          },
        }),
      );
      renderPage();
      await loaded();
      expect(
        within(region("PRs")).getByText(
          "Merge status isn't updating: the GitHub token needs replacing.",
        ),
      ).toBeInTheDocument();
    });

    it("stays quiet about the token when stalled with no PRs and no repos", async () => {
      serveRelease(
        admin,
        detecting({
          merge_check: "stalled",
          pull_requests: [],
          pr_detection: { enabled: false, repos: [], limit_reached: false },
        }),
      );
      renderPage();
      await loaded();
      const prs = region("PRs");
      expect(within(prs).getByText("No PRs yet.")).toBeVisible();
      expect(prs).not.toHaveTextContent("token needs replacing");
    });

    it("names the branch in the empty state only while detection looks for it", async () => {
      serveRelease(admin, detecting({ pull_requests: [] }));
      renderPage();
      await loaded();
      expect(
        within(region("PRs")).getByText("No PRs from branch 2701 yet."),
      ).toBeVisible();
    });

    it("keeps the plain empty state when no repo is wanted", async () => {
      serveRelease(
        admin,
        detecting({
          pull_requests: [],
          pr_detection: { enabled: true, repos: [], limit_reached: false },
        }),
      );
      renderPage();
      await loaded();
      expect(within(region("PRs")).getByText("No PRs yet.")).toBeVisible();
    });

    it("warns that changing the branch removes found PRs", async () => {
      serveRelease(admin, detecting());
      renderPage();
      await loaded();
      await userEvent.click(screen.getByRole("button", { name: "Edit release" }));
      const form = screen.getByRole("form", { name: "Edit release" });
      const note =
        "Changing the branch removes the PRs found on GitHub for this release.";
      expect(within(form).queryByText(note)).not.toBeInTheDocument();
      await userEvent.type(within(form).getByRole("textbox", { name: "Branch" }), "x");
      expect(within(form).getByText(note)).toBeInTheDocument();
    });

    it("does not warn about the branch when nothing was found", async () => {
      serveRelease(admin, detecting({ pull_requests: [] }));
      renderPage();
      await loaded();
      await userEvent.click(screen.getByRole("button", { name: "Edit release" }));
      const form = screen.getByRole("form", { name: "Edit release" });
      await userEvent.type(within(form).getByRole("textbox", { name: "Branch" }), "x");
      expect(form).not.toHaveTextContent("Changing the branch removes");
    });

    it("history reads found and dropped PRs as the GitHub check", async () => {
      serveRelease(reader, detecting());
      const event = (id: number, action: string, changes: object): AuditEvent => ({
        id,
        action,
        actor: null,
        subject: null,
        changes: changes as AuditEvent["changes"],
        entity_type: "release_pull_request",
        entity_id: "d12",
        entity_label: null,
        release_id: "r-1",
        occurred_at: "2026-12-18T10:00:00Z",
      });
      server.use(
        http.get(`${BASE}/history`, () =>
          HttpResponse.json({
            items: [
              event(2, "release.pull_request_dropped", {
                pull_request: "example-org/example-repo#12",
                repo: "example-org/example-repo",
                reason: "repo_not_on_release",
              }),
              event(1, "release.pull_request_detected", {
                pull_request: "example-org/example-repo#12",
                branch: "2701",
                status: "open",
              }),
            ],
            next_cursor: null,
          }),
        ),
      );
      renderPage();
      await loaded();
      await userEvent.click(screen.getByRole("tab", { name: "History" }));
      const panel = screen.getByRole("tabpanel", { name: "History" });
      const found = (
        await within(panel).findByText("Found example-repo #12 on branch 2701")
      ).closest("tr")!;
      expect(within(found).getByText("GitHub check")).toBeInTheDocument();
      const dropped = within(panel)
        .getByText(
          "Dropped example-repo #12: the release no longer checks example-org/example-repo",
        )
        .closest("tr")!;
      expect(within(dropped).getByText("GitHub check")).toBeInTheDocument();
    });
  });

  it("head labels the owner and the branch PRs are found on", async () => {
    serveRelease(
      reader,
      baseRelease({ owner: person("u-ana", "Ana Ruiz"), branch: "release/2523" }),
    );
    renderPage();
    await loaded();
    const terms = screen.getAllByRole("term");
    const values = screen.getAllByRole("definition");
    expect(terms.map((t) => t.textContent)).toEqual(["Owner", "Branch"]);
    expect(values.map((v) => v.textContent)).toEqual(["Ana Ruiz", "release/2523"]);
  });

  it("head puts the status beside the version, outside the title", async () => {
    serveRelease(reader);
    renderPage();
    await loaded();
    const title = screen.getByRole("heading", { level: 1, name: "Release 2523" });
    expect(title.nextElementSibling).toHaveTextContent(/^Planning$/);
  });

  it("head sets the facts apart, after the title and its actions", async () => {
    serveRelease(admin);
    renderPage();
    await loaded();
    const edit = screen.getByRole("button", { name: "Edit release" });
    const owner = screen.getByText("Owner", { selector: "dt" });
    expect(
      edit.compareDocumentPosition(owner) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("head leaves Branch out when the release has none", async () => {
    serveRelease(reader, baseRelease({ branch: "" }));
    renderPage();
    await loaded();
    expect(screen.getAllByRole("term").map((t) => t.textContent)).toEqual(["Owner"]);
  });

  it("edit changes the owner", async () => {
    const state = serveRelease(admin);
    acceptPatch(state);
    renderPage();
    await loaded();

    await userEvent.click(screen.getByRole("button", { name: "Edit release" }));
    const form = screen.getByRole("form", { name: "Edit release" });
    const owner = within(form).getByRole("combobox", { name: "Release owner" });
    await within(form).findByRole("option", { name: "Ana Ruiz" });
    expect(owner).toHaveValue(ADMIN_ID);
    expect(
      within(owner)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Ana Ruiz", "Dev Admin (you)"]);
    await userEvent.selectOptions(owner, "Ana Ruiz");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    await expectNotice("Release saved.");
    expect(state.bodies.at(-1)?.body).toEqual({ row_version: 3, owner_id: "u-ana" });
    expect(
      await screen.findByText("Ana Ruiz", { selector: ".release-owner" }),
    ).toBeInTheDocument();
  });

  it("edit requires an eligible owner when the current one isn't", async () => {
    const state = serveRelease(
      admin,
      baseRelease({ owner: person("u-gail", "Gail Gone") }),
    );
    acceptPatch(state);
    renderPage();
    await loaded();

    await userEvent.click(screen.getByRole("button", { name: "Edit release" }));
    const form = screen.getByRole("form", { name: "Edit release" });
    const owner = within(form).getByRole("combobox", { name: "Release owner" });
    const current = await within(form).findByRole("option", {
      name: "Gail Gone (no longer eligible)",
    });
    expect((current as HTMLOptionElement).selected).toBe(true);
    expect(owner).toHaveValue("u-gail");
    const why = "Gail Gone is no longer an active Admin or Release Admin.";
    expect(owner).toHaveAccessibleDescription(why);

    // Even a summary-only save waits for an eligible owner.
    await userEvent.type(within(form).getByRole("textbox", { name: "Summary" }), "-x");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(owner).toHaveAttribute("aria-invalid", "true");
    // The error replaces the hint rather than repeating it on a second line.
    expect(owner).toHaveAccessibleDescription(OWNER_MESSAGE);
    expect(within(form).queryByText(why)).toBeNull();
    await waitFor(() => expect(owner).toHaveFocus());
    expect(state.bodies).toEqual([]);

    await userEvent.selectOptions(owner, "Ana Ruiz");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await expectNotice("Release saved.");
    expect(state.bodies.at(-1)?.body).toEqual({
      row_version: 3,
      summary_md: "Ships the **billing** fixes.-x",
      owner_id: "u-ana",
    });
    expect(
      await screen.findByText("Ana Ruiz", { selector: ".release-owner" }),
    ).toBeInTheDocument();
  });

  it("edit sends a changed branch and shows a refused branch under the field", async () => {
    const state = serveRelease(admin);
    let refuse = true;
    server.use(
      http.patch(BASE, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        state.bodies.push({ path: "patch", body });
        if (refuse) {
          refuse = false;
          return apiError(422, "validation_error", "Invalid request.", [
            { field: "branch", message: "Enter a Git branch name, like 2701." },
          ]);
        }
        state.release = {
          ...state.release,
          branch: body.branch as string,
          row_version: 4,
        };
        return HttpResponse.json(state.release);
      }),
    );
    renderPage();
    await loaded();

    await userEvent.click(screen.getByRole("button", { name: "Edit release" }));
    const form = screen.getByRole("form", { name: "Edit release" });
    const branch = within(form).getByRole("textbox", { name: "Branch" });
    expect(branch).toHaveValue("2523");
    expect(branch).toHaveAccessibleDescription(
      "Releases look for PRs from this branch. Usually the version.",
    );
    await userEvent.clear(branch);
    await userEvent.type(branch, "bad branch");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(
      await within(form).findByText("Enter a Git branch name, like 2701."),
    ).toBeVisible();
    expect(branch).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => expect(branch).toHaveFocus());

    await userEvent.clear(branch);
    await userEvent.type(branch, "release/2523");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await expectNotice("Release saved.");
    expect(state.bodies.at(-1)?.body).toEqual({ row_version: 3, branch: "release/2523" });
    expect(
      await screen.findByText("release/2523", { selector: ".release-branch" }),
    ).toBeInTheDocument();
  });

  it("edits the summary and leaves an unchanged branch out", async () => {
    const state = serveRelease(admin);
    server.use(
      http.patch(BASE, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        state.bodies.push({ path: "patch", body });
        state.release = {
          ...state.release,
          summary_md: body.summary_md as string,
          row_version: 4,
        };
        return HttpResponse.json(state.release);
      }),
    );
    renderPage();
    await loaded();

    await userEvent.click(screen.getByRole("button", { name: "Edit release" }));
    const form = screen.getByRole("form", { name: "Edit release" });
    expect(within(form).getByRole("textbox", { name: "Summary" })).toHaveFocus();
    const summary = within(form).getByRole("textbox", { name: "Summary" });
    await userEvent.clear(summary);
    await userEvent.type(summary, "Now with *search*.");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    await expectNotice("Release saved.");
    expect(state.bodies.at(-1)?.body).toEqual({
      row_version: 3,
      summary_md: "Now with *search*.",
    });
    expect(screen.queryByRole("form", { name: "Edit release" })).not.toBeInTheDocument();
    expect(within(region("Summary")).getByText("search").tagName).toBe("EM");
  });

  it("shows Reload on a stale save", async () => {
    const state = serveRelease(admin);
    server.use(
      http.patch(BASE, () =>
        apiError(
          409,
          "stale_row_version",
          "This release was changed by someone else. Reload and try again.",
        ),
      ),
    );
    renderPage();
    await loaded();

    await userEvent.click(screen.getByRole("button", { name: "Edit release" }));
    const form = screen.getByRole("form", { name: "Edit release" });
    await userEvent.type(within(form).getByRole("textbox", { name: "Summary" }), "-x");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    const alert = await within(form).findByRole("alert");
    expect(alert).toHaveTextContent(
      "This release was changed by someone else. Reload and try again.",
    );
    state.release = {
      ...state.release,
      summary_md: "Changed elsewhere.",
      row_version: 5,
    };
    await userEvent.click(within(alert).getByRole("button", { name: "Reload" }));
    expect(
      await within(region("Summary")).findByText("Changed elsewhere."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Edit release" })).not.toBeInTheDocument();
  });

  it("adds, edits and removes a PR", async () => {
    const state = serveRelease(admin);
    const toPr = (id: string, url: string) => {
      const [, owner, repo, , n] = new URL(url).pathname.split("/");
      return {
        id,
        owner,
        repo,
        number: Number(n),
        url,
        status: null,
        merged_at: null,
        source: "manual" as const,
      };
    };
    server.use(
      http.post(`${BASE}/pull-requests`, async ({ request }) => {
        const body = (await request.json()) as { url: string };
        state.bodies.push({ path: "add-pr", body });
        const pr = toPr("p3", body.url);
        state.release = {
          ...state.release,
          pull_requests: [...state.release.pull_requests, pr],
        };
        return HttpResponse.json(pr, { status: 201 });
      }),
      http.patch(`${BASE}/pull-requests/p1`, async ({ request }) => {
        const body = (await request.json()) as { url: string };
        state.bodies.push({ path: "edit-pr", body });
        const pr = toPr("p1", body.url);
        state.release = {
          ...state.release,
          pull_requests: state.release.pull_requests.map((p) => (p.id === "p1" ? pr : p)),
        };
        return HttpResponse.json(pr);
      }),
      http.delete(`${BASE}/pull-requests/p2`, () => {
        state.bodies.push({ path: "remove-pr", body: null });
        state.release = {
          ...state.release,
          pull_requests: state.release.pull_requests.filter((p) => p.id !== "p2"),
        };
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderPage();
    await loaded();
    await editSection("PRs");
    const prs = region("PRs");

    await userEvent.click(within(prs).getByRole("button", { name: "Add PR" }));
    const add = within(prs).getByRole("form", { name: "Add PR" });
    const field = within(add).getByRole("textbox", { name: "Pull request link" });
    expect(field).toHaveFocus();
    expect(within(add).getAllByRole("textbox")).toHaveLength(1);
    expect(add).toHaveTextContent(
      "Paste the PR from GitHub, like github.com/litmoscorp/Litmos_Core/pull/11057.",
    );
    await userEvent.type(field, " https://github.com/example-org/kungfu/pull/237 ");
    await userEvent.click(within(add).getByRole("button", { name: "Add PR" }));
    await expectNotice("PR added.");
    // Focus comes back to Add PR, so the next PR can be added from the keyboard.
    await waitFor(() =>
      expect(within(prs).getByRole("button", { name: "Add PR" })).toHaveFocus(),
    );
    expect(state.bodies.at(-1)?.body).toEqual({
      url: "https://github.com/example-org/kungfu/pull/237",
    });
    expect(
      await within(prs).findByRole("link", { name: "kungfu #237" }),
    ).toBeInTheDocument();

    await userEvent.click(within(prs).getByRole("button", { name: "Edit core #11057" }));
    const edit = within(prs).getByRole("form", { name: "Edit core #11057" });
    const url = within(edit).getByRole("textbox", { name: "Pull request link" });
    expect(url).toHaveValue("https://github.com/example-org/core/pull/11057");
    // Saving it unchanged sends nothing.
    const sent = state.bodies.length;
    await userEvent.click(within(edit).getByRole("button", { name: "Save" }));
    expect(state.bodies).toHaveLength(sent);
    expect(
      within(prs).queryByRole("form", { name: "Edit core #11057" }),
    ).not.toBeInTheDocument();

    await userEvent.click(within(prs).getByRole("button", { name: "Edit core #11057" }));
    const again = within(prs).getByRole("form", { name: "Edit core #11057" });
    const input = within(again).getByRole("textbox", { name: "Pull request link" });
    await userEvent.clear(input);
    await userEvent.type(input, "https://github.com/example-org/core/pull/11058");
    await userEvent.click(within(again).getByRole("button", { name: "Save" }));
    await expectNotice("PR saved.");
    expect(state.bodies.at(-1)?.body).toEqual({
      url: "https://github.com/example-org/core/pull/11058",
    });
    expect(
      await within(prs).findByRole("link", { name: "core #11058" }),
    ).toBeInTheDocument();

    await userEvent.click(
      within(prs).getByRole("button", { name: "Remove secrets #217" }),
    );
    const strip = within(prs).getByRole("group", { name: "Remove secrets #217" });
    expect(strip).toHaveTextContent('Remove "secrets #217" from this release?');
    await userEvent.click(within(strip).getByRole("button", { name: "Remove" }));
    await expectNotice("PR removed.");
    await waitFor(() =>
      expect(
        within(prs).queryByRole("link", { name: "secrets #217" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("shows the server's reason under the PR link field", async () => {
    serveRelease(admin);
    server.use(
      http.post(`${BASE}/pull-requests`, () =>
        HttpResponse.json(
          {
            error: {
              code: "pull_request_duplicate",
              message: "This PR is already on the release.",
              fields: [{ field: "url", message: "This PR is already on the release." }],
            },
          },
          { status: 422 },
        ),
      ),
    );
    renderPage();
    await loaded();
    await editSection("PRs");
    const prs = region("PRs");
    await userEvent.click(within(prs).getByRole("button", { name: "Add PR" }));
    const add = within(prs).getByRole("form", { name: "Add PR" });
    const field = within(add).getByRole("textbox", { name: "Pull request link" });
    await userEvent.type(field, "https://github.com/example-org/core/pull/11057");
    await userEvent.click(within(add).getByRole("button", { name: "Add PR" }));
    expect(
      await within(add).findByText("This PR is already on the release."),
    ).toBeInTheDocument();
    await waitFor(() => expect(field).toHaveFocus());
  });

  it("adds a component from the active ones not yet in the release", async () => {
    const state = serveRelease(admin);
    server.use(
      http.get("/api/v1/components", () =>
        HttpResponse.json([
          catalogueItem("c-e1", "Billing API"),
          catalogueItem("c-new", "Notifications"),
          catalogueItem("c-old", "Old Batch", false),
          catalogueItem("c-e3", "Search"),
          catalogueItem("c-e4", "Web App"),
        ]),
      ),
      http.post(`${BASE}/components`, async ({ request }) => {
        const body = (await request.json()) as { component_id: string };
        state.bodies.push({ path: "add-component", body });
        const added = entry("e5", "Notifications", person(ADMIN_ID, "Dev Admin"));
        added.component.id = "c-new";
        state.release = {
          ...state.release,
          components: [...state.release.components, added],
        };
        return HttpResponse.json(added, { status: 201 });
      }),
    );
    renderPage();
    await loaded();
    await editSection("components");
    const section = region("Components");

    const select = await within(section).findByRole("combobox", { name: "Component" });
    await waitFor(() =>
      expect(
        within(select)
          .getAllByRole("option")
          .filter((o) => !(o as HTMLOptionElement).disabled)
          .map((o) => o.textContent),
      ).toEqual(["Notifications"]),
    );
    await userEvent.selectOptions(select, "Notifications");
    // The held caption opens in the picker's foot, not above the list, so nothing jumps.
    const picker = within(section).getByRole("form", { name: "Add component" });
    expect(
      within(picker).getByText("Save or cancel your changes first."),
    ).toBeInTheDocument();
    await userEvent.click(within(section).getByRole("button", { name: "Add" }));

    await expectNotice("Notifications added.");
    // Spoken only: a visible line above the tabs would push the whole page down.
    expect(document.querySelector(".notice")).toBeEmptyDOMElement();
    expect(state.bodies.at(-1)?.body).toEqual({
      component_id: "c-new",
      all_destinations: true,
    });
    expect(
      await within(section).findByText(
        "Every active component is already in this release.",
      ),
    ).toBeInTheDocument();
  });

  it("refetches the release after a conflict so stale controls disappear", async () => {
    const state = serveRelease(admin);
    let fetches = 0;
    server.use(
      http.get(BASE, () => {
        fetches += 1;
        return HttpResponse.json(state.release);
      }),
      http.get("/api/v1/components", () =>
        HttpResponse.json([catalogueItem("c-new", "Notifications")]),
      ),
      http.post(`${BASE}/components`, () => {
        // Someone cancelled the release while this page was open.
        state.release = { ...state.release, status: "cancelled", row_version: 4 };
        return apiError(409, "release_read_only", "This release is read-only.");
      }),
    );
    renderPage();
    await loaded();
    await editSection("components");
    const section = region("Components");
    const select = await within(section).findByRole("combobox", { name: "Component" });
    await waitFor(() => expect(within(select).getAllByRole("option")).toHaveLength(2));
    await userEvent.selectOptions(select, "Notifications");
    const before = fetches;
    await userEvent.click(within(section).getByRole("button", { name: "Add" }));

    await waitFor(() => expect(fetches).toBeGreaterThan(before));
    await waitFor(() =>
      expect(
        within(region("Components")).queryByRole("combobox", { name: "Component" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("contributor sees Remove only on their own entries", async () => {
    const state = serveRelease(contributor);
    server.use(
      http.get("/api/v1/components", () => HttpResponse.json([])),
      http.delete(`${BASE}/components/e1`, () => {
        state.bodies.push({ path: "remove-component", body: null });
        state.release = {
          ...state.release,
          components: state.release.components.filter((c) => c.id !== "e1"),
        };
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderPage();
    await loaded();
    await editSection("components");
    const section = region("Components");

    const removes = within(section).getAllByRole("button", { name: /^Remove / });
    expect(removes.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Remove Billing API",
    ]);
    // No release-level controls for a contributor.
    expect(
      screen.queryByRole("button", { name: "Edit release" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add PR" })).not.toBeInTheDocument();

    await userEvent.click(removes[0]);
    const strip = within(section).getByRole("group", { name: "Remove Billing API" });
    await userEvent.click(within(strip).getByRole("button", { name: "Remove" }));
    await expectNotice("Billing API removed.");
    expect(state.bodies.at(-1)?.path).toBe("remove-component");
  });

  it("cancels with a required reason and becomes read-only", async () => {
    const state = serveRelease(admin);
    server.use(
      http.get("/api/v1/components", () => HttpResponse.json([])),
      http.post(`${BASE}/cancel`, async ({ request }) => {
        const body = (await request.json()) as { reason: string; row_version: number };
        state.bodies.push({ path: "cancel", body });
        state.release = {
          ...state.release,
          status: "cancelled",
          status_reason: body.reason,
          row_version: 4,
        };
        return HttpResponse.json(state.release);
      }),
    );
    renderPage();
    await loaded();

    await userEvent.click(screen.getByRole("button", { name: "Cancel release" }));
    const form = screen.getByRole("form", { name: "Cancel release" });
    await userEvent.click(within(form).getByRole("button", { name: "Cancel release" }));
    expect(
      within(form).getByText("Give a reason (up to 500 characters)."),
    ).toBeInTheDocument();
    expect(state.bodies).toHaveLength(0);

    await userEvent.type(
      within(form).getByRole("textbox", { name: "Reason" }),
      "Moved into 2524",
    );
    await userEvent.click(within(form).getByRole("button", { name: "Cancel release" }));

    await expectNotice("Release cancelled.");
    expect(state.bodies.at(-1)?.body).toEqual({
      row_version: 3,
      reason: "Moved into 2524",
    });
    expect(await screen.findByText("Cancelled: Moved into 2524")).toBeInTheDocument();
    expect(screen.getByText("Cancelled")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Edit release" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add PR" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Remove / })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Component" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Cancel release" }),
    ).not.toBeInTheDocument();
  });

  it("admin reopens a cancelled release", async () => {
    const state = serveRelease(
      admin,
      baseRelease({ status: "cancelled", status_reason: "Moved into 2524" }),
    );
    server.use(
      http.get("/api/v1/components", () => HttpResponse.json([])),
      http.post(`${BASE}/reopen`, async ({ request }) => {
        const body = (await request.json()) as { reason: string };
        state.bodies.push({ path: "reopen", body });
        state.release = {
          ...state.release,
          status: "planning",
          status_reason: body.reason,
          row_version: 4,
        };
        return HttpResponse.json(state.release);
      }),
    );
    renderPage();
    await loaded();
    expect(screen.getByText("Cancelled: Moved into 2524")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Reopen release" }));
    const form = screen.getByRole("form", { name: "Reopen release" });
    await userEvent.type(
      within(form).getByRole("textbox", { name: "Reason" }),
      "Back on",
    );
    await userEvent.click(within(form).getByRole("button", { name: "Reopen release" }));

    await expectNotice("Release reopened.");
    expect(state.bodies.at(-1)?.body).toEqual({ row_version: 3, reason: "Back on" });
    expect(
      await screen.findByRole("button", { name: "Edit release" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Planning")).toBeInTheDocument();
    expect(screen.queryByText(/^Cancelled:/)).not.toBeInTheDocument();
  });

  it("reader sees no edit controls", async () => {
    serveRelease(reader);
    renderPage();
    await loaded();
    await screen.findByRole("link", { name: "core #11057" });

    for (const name of [
      "Edit release",
      "Add PR",
      "Add",
      "Cancel release",
      "Reopen release",
    ]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(
      screen.queryByRole("button", { name: /^(Edit|Remove) / }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    // History is for everyone who can view the release.
    expect(screen.getByRole("tab", { name: "History" })).toBeInTheDocument();
  });

  it("history reads merge checks as the GitHub check", async () => {
    serveRelease(reader);
    const at = "2026-12-18T10:00:00Z";
    const event = (id: number, action: string, changes: object): AuditEvent => ({
      id,
      action,
      actor: null,
      subject: null,
      changes: changes as AuditEvent["changes"],
      entity_type: "release_pull_request",
      entity_id: "pr-1",
      entity_label: null,
      release_id: "r-1",
      occurred_at: at,
    });
    server.use(
      http.get(`${BASE}/history`, () =>
        HttpResponse.json({
          items: [
            event(3, "release.pull_request_status_changed", {
              pull_request: "example-org/core#1",
              from: "open",
              to: "merged",
            }),
            event(2, "release.pull_request_status_changed", {
              pull_request: "example-org/core#2",
              from: null,
              to: "open",
            }),
            { ...event(1, "release.started", {}), entity_type: "release" },
          ],
          next_cursor: null,
        }),
      ),
    );
    renderPage();
    await loaded();
    await userEvent.click(screen.getByRole("tab", { name: "History" }));
    const panel = screen.getByRole("tabpanel", { name: "History" });
    const merged = (await within(panel).findByText("core #1 merged")).closest("tr")!;
    expect(within(merged).getByText("GitHub check")).toBeInTheDocument();
    const open = within(panel).getByText("core #2 is open").closest("tr")!;
    expect(within(open).getByText("GitHub check")).toBeInTheDocument();
    // Other events with no actor keep their own wording.
    const rows = within(panel).getAllByRole("row");
    expect(rows.at(-1)).toHaveTextContent("system");
  });

  it("history tab lists this release's events", async () => {
    serveRelease(reader);
    const event = (id: number, action: string, changes: object | null): AuditEvent => ({
      id,
      action,
      actor: { id: ADMIN_ID, display_name: "Dev Admin" },
      subject: null,
      changes: changes as AuditEvent["changes"],
      entity_type: "release",
      entity_id: "r-1",
      entity_label: "2523",
      release_id: "r-1",
      occurred_at: "2026-11-20T10:00:00Z",
    });
    const cursors: (string | null)[] = [];
    server.use(
      http.get(`${BASE}/history`, ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        cursors.push(cursor);
        return HttpResponse.json(
          cursor
            ? {
                items: [event(1, "release.created", { version: "2523" })],
                next_cursor: null,
              }
            : {
                items: [
                  event(4, "release.updated", {
                    git_branch: { from: "", to: "release/2523" },
                  }),
                  event(3, "release.component_added", { component: "Search" }),
                  event(2, "release.link_added", {
                    label: "Sprint board",
                    url: "https://x",
                  }),
                ],
                next_cursor: "c2",
              },
        );
      }),
    );
    renderPage();
    await loaded();

    await userEvent.click(screen.getByRole("tab", { name: "History" }));
    expect(screen.getByRole("tab", { name: "History" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    const panel = screen.getByRole("tabpanel", { name: "History" });
    expect(
      await within(panel).findByText("Search added to release 2523"),
    ).toBeInTheDocument();
    expect(
      within(panel).getByText('Link "Sprint board" added to release 2523'),
    ).toBeInTheDocument();

    await userEvent.click(within(panel).getByRole("button", { name: "Load more" }));
    expect(await within(panel).findByText("Release 2523 created")).toBeInTheDocument();
    expect(cursors).toEqual([null, "c2"]);
    const sentences = within(panel)
      .getAllByRole("rowheader")
      .map((th) => th.textContent);
    expect(sentences).toEqual([
      "Release 2523 updated",
      "Search added to release 2523",
      'Link "Sprint board" added to release 2523',
      "Release 2523 created",
    ]);
    // Rows carry no numbers: no event ids on screen.
    expect(panel).not.toHaveTextContent(/#\d/);
    // History reads as sentences: no action codes, and release fields in reader words.
    expect(panel).not.toHaveTextContent(/release\.\w+/);
    expect(within(panel).queryByRole("columnheader", { name: "Action" })).toBeNull();
    const updated = within(panel).getByText("Release 2523 updated").closest("tr")!;
    expect(within(updated).getByRole("listitem")).toHaveTextContent(
      "Git branchnone → release/2523",
    );
    expect(within(updated).getByText("Git branch")).toHaveClass("change-field");
  });

  it("holds PR writes while the release draft has unsaved changes", async () => {
    const state = serveRelease(admin);
    server.use(
      http.get("/api/v1/components", () => HttpResponse.json([])),
      http.post(`${BASE}/pull-requests`, async ({ request }) => {
        const body = (await request.json()) as { url: string };
        const pr = {
          id: "p3",
          owner: "example-org",
          repo: "kungfu",
          number: 237,
          status: null,
          merged_at: null,
          source: "manual" as const,
          ...body,
        };
        state.release = {
          ...state.release,
          pull_requests: [...state.release.pull_requests, pr],
          row_version: state.release.row_version + 1,
        };
        return HttpResponse.json(pr, { status: 201 });
      }),
      http.patch(BASE, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        state.bodies.push({ path: "patch", body });
        state.release = {
          ...state.release,
          summary_md: body.summary_md as string,
          row_version: state.release.row_version + 1,
        };
        return HttpResponse.json(state.release);
      }),
    );
    renderPage();
    await loaded();
    await editSection("PRs", "components");

    await userEvent.click(screen.getByRole("button", { name: "Edit release" }));
    const form = screen.getByRole("form", { name: "Edit release" });

    // Untouched, the form doesn't hold anything; a PR write bumps row_version under it.
    const links = region("PRs");
    await userEvent.click(within(links).getByRole("button", { name: "Add PR" }));
    const add = within(links).getByRole("form", { name: "Add PR" });
    await userEvent.type(
      within(add).getByRole("textbox", { name: "Pull request link" }),
      "https://github.com/example-org/kungfu/pull/237",
    );
    await userEvent.click(within(add).getByRole("button", { name: "Add PR" }));
    await expectNotice("PR added.");
    expect(screen.getByRole("form", { name: "Edit release" })).toBe(form);

    const summary = within(form).getByRole("textbox", { name: "Summary" });
    await userEvent.clear(summary);
    await userEvent.type(summary, "Draft that must survive.");

    for (const name of ["Add PR", "Edit core #11057", "Remove core #11057"]) {
      const button = within(links).getByRole("button", { name });
      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button).toHaveAccessibleDescription("Save or cancel your changes first.");
    }
    const cancel = screen.getByRole("button", { name: "Cancel release" });
    expect(cancel).toHaveAttribute("aria-disabled", "true");
    expect(cancel).toHaveAccessibleDescription("Save or cancel your changes first.");
    await userEvent.click(within(links).getByRole("button", { name: "Add PR" }));
    expect(within(links).queryByRole("form", { name: "Add PR" })).not.toBeInTheDocument();
    // Component writes don't bump row_version, so they stay available.
    expect(
      within(region("Components")).getByRole("button", { name: "Remove Billing API" }),
    ).not.toHaveAttribute("aria-disabled", "true");

    expect(summary).toHaveValue("Draft that must survive.");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await expectNotice("Release saved.");
    expect(state.bodies.at(-1)?.body).toEqual({
      row_version: 4,
      summary_md: "Draft that must survive.",
    });
    expect(within(links).getByRole("button", { name: "Add PR" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("admin sees Remove on other users' entries", async () => {
    serveRelease(admin);
    server.use(http.get("/api/v1/components", () => HttpResponse.json([])));
    renderPage();
    await loaded();
    await editSection("components");
    const removes = within(region("Components")).getAllByRole("button", {
      name: /^Remove /,
    });
    expect(removes.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Remove Billing API",
      "Remove Legacy Reports",
      "Remove Search",
      "Remove Web App",
    ]);
  });

  it("shows Retry when the release can't be loaded", async () => {
    let fail = true;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(reader)),
      http.get(BASE, () =>
        fail
          ? apiError(500, "internal_error", "Something went wrong.")
          : HttpResponse.json(baseRelease()),
      ),
    );
    renderPage();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Something went wrong.");
    fail = false;
    await userEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    await loaded();
  });

  it("the release head shows its status as a pill", async () => {
    serveRelease(reader, baseRelease({ status: "completed", status_reason: null }));
    renderPage();
    await loaded();
    const pill = screen.getByText("Completed", { selector: ".release-status" });
    expect(pill).toHaveClass("status-pill");
    expect(pill).toHaveAttribute("data-tone", "success");
  });

  it("admin reopens a completed release", async () => {
    const state = serveRelease(
      admin,
      baseRelease({ status: "completed", status_reason: null }),
    );
    server.use(
      http.get("/api/v1/components", () => HttpResponse.json([])),
      http.post(`${BASE}/reopen`, async ({ request }) => {
        const body = (await request.json()) as { reason: string };
        state.bodies.push({ path: "reopen", body });
        state.release = { ...state.release, status: "planning", row_version: 4 };
        return HttpResponse.json(state.release);
      }),
    );
    renderPage();
    await loaded();
    expect(screen.getByText("Completed")).toBeInTheDocument();
    expect(screen.queryByText(/^Cancelled:/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Edit release" }),
    ).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Reopen release" }));
    const form = screen.getByRole("form", { name: "Reopen release" });
    await userEvent.type(
      within(form).getByRole("textbox", { name: "Reason" }),
      "Hotfix needed",
    );
    await userEvent.click(within(form).getByRole("button", { name: "Reopen release" }));

    await expectNotice("Release reopened.");
    expect(state.bodies.at(-1)?.body).toEqual({
      row_version: 3,
      reason: "Hotfix needed",
    });
    expect(
      await screen.findByRole("button", { name: "Edit release" }),
    ).toBeInTheDocument();
  });

  it("shows not found for an unknown release", async () => {
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(reader)),
      http.get("/api/v1/releases/nope", () =>
        apiError(404, "not_found", "Release not found."),
      ),
    );
    renderWithProviders(<App />, "/releases/nope");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Release not found" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to Releases" })).toHaveAttribute(
      "href",
      "/releases",
    );
  });
});

type ReleaseDestination = components["schemas"]["ReleaseDestinationOut"];
type CatalogueDestination = components["schemas"]["DestinationOut"];

const releaseDestination = (
  id: string,
  name: string,
  code: string,
  planned_on: string | null = null,
): ReleaseDestination => ({
  id,
  destination: { id: `d-${code.toLowerCase()}`, name, code, is_active: true },
  planned_on,
  status: "not_started",
  done_count: 0,
  total_count: 0,
  started_at: null,
  completed_at: null,
});

const catalogueDestination = (
  name: string,
  code: string,
  is_active = true,
): CatalogueDestination => ({
  id: `d-${code.toLowerCase()}`,
  name,
  code,
  is_active,
  row_version: 1,
  created_at: "2026-10-01T09:00:00Z",
});

const EUROPE = releaseDestination("rd1", "Europe", "EU", "2026-12-04");
const AUSTRALIA = releaseDestination("rd2", "Australia", "AU");
const scoped = (e: Entry, ...destinations: ReleaseDestination[]): Entry => ({
  ...e,
  all_destinations: false,
  destinations: destinations.map((d) => ({
    id: d.id,
    name: d.destination.name,
    code: d.destination.code,
  })),
});

/** The release's destinations and the catalogue behind them; writes update the served release. */
function serveDestinations(
  state: { release: Release; bodies: { path: string; body: unknown }[] },
  catalogue: CatalogueDestination[] = [
    catalogueDestination("Australia", "AU"),
    catalogueDestination("Europe", "EU"),
    catalogueDestination("Old Region", "OLD", false),
  ],
) {
  server.use(
    http.get("/api/v1/destinations", () => HttpResponse.json(catalogue)),
    http.post(`${BASE}/destinations`, async ({ request }) => {
      const body = (await request.json()) as {
        destination_id: string;
        planned_on?: string;
      };
      state.bodies.push({ path: "add-destination", body });
      const from = catalogue.find((d) => d.id === body.destination_id)!;
      const added = releaseDestination(
        `rd-${from.code.toLowerCase()}`,
        from.name,
        from.code,
        body.planned_on ?? null,
      );
      state.release = {
        ...state.release,
        destinations: [...state.release.destinations, added].sort((a, b) =>
          a.destination.name.localeCompare(b.destination.name),
        ),
      };
      return HttpResponse.json(added, { status: 201 });
    }),
    http.patch(`${BASE}/destinations/:id`, async ({ request, params }) => {
      const body = (await request.json()) as { planned_on: string | null };
      state.bodies.push({ path: `plan-${String(params.id)}`, body });
      state.release = {
        ...state.release,
        destinations: state.release.destinations.map((d) =>
          d.id === params.id ? { ...d, planned_on: body.planned_on } : d,
        ),
      };
      return HttpResponse.json(
        state.release.destinations.find((d) => d.id === params.id),
      );
    }),
    http.delete(`${BASE}/destinations/:id`, ({ params }) => {
      state.bodies.push({ path: `remove-${String(params.id)}`, body: null });
      state.release = {
        ...state.release,
        destinations: state.release.destinations.filter((d) => d.id !== params.id),
      };
      return new HttpResponse(null, { status: 204 });
    }),
    http.put(`${BASE}/components/:id/destinations`, async ({ request, params }) => {
      const body = (await request.json()) as {
        all_destinations: boolean;
        destination_ids?: string[];
      };
      state.bodies.push({ path: `scope-${String(params.id)}`, body });
      const chosen = body.all_destinations
        ? []
        : state.release.destinations.filter((d) => body.destination_ids?.includes(d.id));
      state.release = {
        ...state.release,
        components: state.release.components.map((c) =>
          c.id !== params.id
            ? c
            : body.all_destinations
              ? { ...c, all_destinations: true, destinations: [] }
              : scoped(c, ...chosen),
        ),
      };
      return HttpResponse.json(state.release.components.find((c) => c.id === params.id));
    }),
  );
}

const entryMeta = (section: HTMLElement, name: string) =>
  within(section)
    .getAllByRole("listitem")
    .find((li) => li.querySelector(".entry-name")?.textContent === name)
    ?.querySelector(".entry-meta")?.textContent;

describe("ReleasePage destinations", () => {
  it("lists destinations with planned dates", async () => {
    serveDestinations(
      serveRelease(admin, baseRelease({ destinations: [AUSTRALIA, EUROPE] })),
    );
    renderPage();
    await loaded();
    const section = region("Destinations");

    const items = within(section).getAllByRole("listitem");
    expect(items.map((li) => li.querySelector(".entry-name")?.textContent)).toEqual([
      "Australia (AU)",
      "Europe (EU)",
    ]);
    expect(items[0]).toHaveTextContent("No planned date");
    expect(items[1]).toHaveTextContent(`Planned for ${formatPlannedDate("2026-12-04")}`);
    // Destinations sit above PRs in the aside.
    expect(
      section.compareDocumentPosition(region("PRs")) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("adds a destination", async () => {
    const state = serveRelease(admin, baseRelease({ destinations: [] }));
    serveDestinations(state);
    renderPage();
    await loaded();
    await editSection("destinations");
    const section = region("Destinations");
    expect(within(section).getByText("No destinations yet.")).toBeInTheDocument();
    expect(
      within(section).getByText("Add where this release deploys to build its runbooks."),
    ).toBeInTheDocument();

    await userEvent.click(
      await within(section).findByRole("button", { name: "Add destination" }),
    );
    const form = within(section).getByRole("form", { name: "Add destination" });
    const select = within(form).getByRole("combobox", { name: "Destination" });
    expect(
      within(select)
        .getAllByRole("option")
        .filter((o) => !(o as HTMLOptionElement).disabled)
        .map((o) => o.textContent),
    ).toEqual(["Australia (AU)", "Europe (EU)"]);
    await userEvent.selectOptions(select, "Australia (AU)");
    await userEvent.type(within(form).getByLabelText("Planned date"), "2026-12-05");
    await userEvent.click(within(form).getByRole("button", { name: "Add" }));

    await expectNotice("Australia added.");
    expect(state.bodies.at(-1)?.body).toEqual({
      destination_id: "d-au",
      planned_on: "2026-12-05",
    });
    expect(
      await within(section).findByText(`Planned for ${formatPlannedDate("2026-12-05")}`),
    ).toBeInTheDocument();

    await userEvent.click(
      within(section).getByRole("button", { name: "Add destination" }),
    );
    const again = within(section).getByRole("form", { name: "Add destination" });
    await userEvent.selectOptions(
      within(again).getByRole("combobox", { name: "Destination" }),
      "Europe (EU)",
    );
    await userEvent.click(within(again).getByRole("button", { name: "Add" }));
    await expectNotice("Europe added.");
    // No date chosen, so none is sent.
    expect(state.bodies.at(-1)?.body).toEqual({ destination_id: "d-eu" });
    expect(
      await within(section).findByText(
        "Every active destination is already in this release.",
      ),
    ).toBeInTheDocument();
    expect(
      within(section).queryByRole("button", { name: "Add destination" }),
    ).not.toBeInTheDocument();
  });

  it("sets and clears a planned date", async () => {
    const state = serveRelease(admin, baseRelease({ destinations: [EUROPE] }));
    serveDestinations(state);
    renderPage();
    await loaded();
    await editSection("destinations");
    const section = region("Destinations");

    await userEvent.click(
      within(section).getByRole("button", { name: "Set date for Europe" }),
    );
    const form = within(section).getByRole("form", { name: "Planned date for Europe" });
    const date = within(form).getByLabelText("Planned date");
    expect(date).toHaveValue("2026-12-04");
    await userEvent.clear(date);
    await userEvent.type(date, "2026-12-10");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    await expectNotice("Planned date saved.");
    expect(state.bodies.at(-1)).toEqual({
      path: "plan-rd1",
      body: { planned_on: "2026-12-10" },
    });
    expect(
      await within(section).findByText(`Planned for ${formatPlannedDate("2026-12-10")}`),
    ).toBeInTheDocument();

    await userEvent.click(
      within(section).getByRole("button", { name: "Set date for Europe" }),
    );
    await userEvent.click(
      within(
        within(section).getByRole("form", { name: "Planned date for Europe" }),
      ).getByRole("button", { name: "Clear" }),
    );
    await waitFor(() =>
      expect(state.bodies.at(-1)).toEqual({
        path: "plan-rd1",
        body: { planned_on: null },
      }),
    );
    expect(await within(section).findByText("No planned date")).toBeInTheDocument();
  });

  it("removes a destination after confirmation", async () => {
    const state = serveRelease(admin, baseRelease({ destinations: [AUSTRALIA, EUROPE] }));
    serveDestinations(state);
    renderPage();
    await loaded();
    await editSection("destinations");
    const section = region("Destinations");

    await userEvent.click(within(section).getByRole("button", { name: "Remove Europe" }));
    const strip = within(section).getByRole("group", { name: "Remove Europe" });
    expect(strip).toHaveTextContent("Remove Europe and its runbook from this release?");
    await userEvent.click(within(strip).getByRole("button", { name: "Remove" }));

    await expectNotice("Europe removed.");
    expect(state.bodies.at(-1)?.path).toBe("remove-rd1");
    await waitFor(() =>
      expect(within(section).queryByText("Europe (EU)")).not.toBeInTheDocument(),
    );
  });

  it("offers Remove only for destinations whose runbook has not started", async () => {
    const started = {
      ...EUROPE,
      status: "in_progress" as const,
      done_count: 1,
      total_count: 4,
    };
    const state = serveRelease(
      admin,
      baseRelease({ destinations: [AUSTRALIA, started] }),
    );
    serveDestinations(state);
    renderPage();
    await loaded();
    await editSection("destinations");
    const section = region("Destinations");

    // The server refuses to remove a started runbook, so the button would only lead to a 409.
    expect(within(section).queryByRole("button", { name: "Remove Europe" })).toBeNull();
    expect(
      within(section).getByRole("button", { name: "Set date for Europe" }),
    ).toBeInTheDocument();
    expect(
      within(section).getByRole("button", { name: "Remove Australia" }),
    ).toBeInTheDocument();
  });

  it("component entries show their destinations", async () => {
    serveDestinations(
      serveRelease(
        reader,
        baseRelease({
          destinations: [AUSTRALIA, EUROPE],
          components: [
            entry("e1", "Billing API", person(CONTRIBUTOR_ID, "Cara Contributor")),
            scoped(entry("e3", "Search", person(LEAD_ID, "Lee Lead")), EUROPE, AUSTRALIA),
            scoped(entry("e4", "Web App", person(ADMIN_ID, "Dev Admin"))),
          ],
        }),
      ),
    );
    renderPage();
    await loaded();
    const section = region("Components");

    expect(entryMeta(section, "Billing API")).toMatch(/ · All destinations$/);
    // Codes follow the release's destination order, not the order the entry lists them.
    expect(entryMeta(section, "Search")).toMatch(/ · AU, EU$/);
    expect(entryMeta(section, "Web App")).toMatch(/ · Goes to no destinations$/);
  });

  it("changes a component's destinations", async () => {
    const state = serveRelease(
      admin,
      baseRelease({
        destinations: [AUSTRALIA, EUROPE],
        components: [scoped(entry("e3", "Search", person(LEAD_ID, "Lee Lead")), EUROPE)],
      }),
    );
    serveDestinations(state);
    server.use(http.get("/api/v1/components", () => HttpResponse.json([])));
    renderPage();
    await loaded();
    await editSection("components");
    const section = region("Components");

    const opener = within(section).getByRole("button", {
      name: "Destinations for Search",
    });
    expect(opener).toHaveTextContent("Destinations…");
    await userEvent.click(opener);
    const form = within(section).getByRole("form", { name: "Destinations for Search" });
    expect(
      within(form).getByText("Ticking every destination includes ones added later."),
    ).toBeInTheDocument();
    const europe = within(form).getByRole("checkbox", { name: "Europe (EU)" });
    const australia = within(form).getByRole("checkbox", { name: "Australia (AU)" });
    expect(europe).toBeChecked();
    expect(australia).not.toBeChecked();

    await userEvent.click(australia);
    await userEvent.click(europe);
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    await expectNotice("Search destinations saved.");
    expect(state.bodies.at(-1)).toEqual({
      path: "scope-e3",
      body: { all_destinations: false, destination_ids: ["rd2"] },
    });
    await waitFor(() => expect(entryMeta(section, "Search")).toMatch(/ · AU$/));

    // Ticking every destination means all of them, including ones added later.
    await userEvent.click(
      within(section).getByRole("button", { name: "Destinations for Search" }),
    );
    const again = within(section).getByRole("form", { name: "Destinations for Search" });
    expect(within(again).getByRole("checkbox", { name: "Australia (AU)" })).toBeChecked();
    await userEvent.click(within(again).getByRole("checkbox", { name: "Europe (EU)" }));
    await userEvent.click(within(again).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(state.bodies.at(-1)?.body).toEqual({ all_destinations: true }),
    );
    await waitFor(() =>
      expect(entryMeta(section, "Search")).toMatch(/ · All destinations$/),
    );
  });

  it("adds a component limited to chosen destinations", async () => {
    const state = serveRelease(
      admin,
      baseRelease({ destinations: [AUSTRALIA, EUROPE], components: [] }),
    );
    serveDestinations(state);
    server.use(
      http.get("/api/v1/components", () =>
        HttpResponse.json([catalogueItem("c-new", "Notifications")]),
      ),
      http.post(`${BASE}/components`, async ({ request }) => {
        const body = (await request.json()) as object;
        state.bodies.push({ path: "add-component", body });
        const added = scoped(
          entry("e5", "Notifications", person(ADMIN_ID, "Dev Admin")),
          EUROPE,
        );
        state.release = { ...state.release, components: [added] };
        return HttpResponse.json(added, { status: 201 });
      }),
    );
    renderPage();
    await loaded();
    await editSection("components");
    const section = region("Components");
    const form = await within(section).findByRole("form", { name: "Add component" });

    await waitFor(() => expect(within(form).getAllByRole("option")).toHaveLength(2));
    await userEvent.selectOptions(
      within(form).getByRole("combobox", { name: "Component" }),
      "Notifications",
    );
    // Collapsed by default: the component goes to every destination unless chosen.
    expect(within(form).queryByRole("checkbox")).not.toBeInTheDocument();
    const chooser = within(form).getByRole("button", { name: "Choose destinations" });
    expect(chooser).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(chooser);
    expect(chooser).toHaveAttribute("aria-expanded", "true");
    expect(
      within(form).getByText("Ticking every destination includes ones added later."),
    ).toBeInTheDocument();
    // Every box starts ticked: that is what "every destination" looks like.
    expect(within(form).getAllByRole("checkbox", { checked: true })).toHaveLength(2);
    await userEvent.click(within(form).getByRole("checkbox", { name: "Australia (AU)" }));
    await userEvent.click(within(form).getByRole("button", { name: "Add" }));

    await expectNotice("Notifications added.");
    expect(state.bodies.at(-1)?.body).toEqual({
      component_id: "c-new",
      all_destinations: false,
      destination_ids: ["rd1"],
    });
    await waitFor(() => expect(entryMeta(section, "Notifications")).toMatch(/ · EU$/));
  });

  it("contributor changes destinations only on own entry", async () => {
    const state = serveRelease(
      contributor,
      baseRelease({ destinations: [AUSTRALIA, EUROPE] }),
    );
    serveDestinations(state);
    server.use(http.get("/api/v1/components", () => HttpResponse.json([])));
    renderPage();
    await loaded();
    await editSection("components");
    const section = region("Components");

    const openers = within(section).getAllByRole("button", {
      name: /^Destinations for /,
    });
    expect(openers.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Destinations for Billing API",
    ]);
    await userEvent.click(openers[0]);
    const form = within(section).getByRole("form", {
      name: "Destinations for Billing API",
    });
    // An entry that goes everywhere shows every box ticked.
    expect(within(form).getAllByRole("checkbox", { checked: true })).toHaveLength(2);
    await userEvent.click(within(form).getByRole("checkbox", { name: "Europe (EU)" }));
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await expectNotice("Billing API destinations saved.");
    expect(state.bodies.at(-1)).toEqual({
      path: "scope-e1",
      body: { all_destinations: false, destination_ids: ["rd2"] },
    });

    // Destinations themselves are managed by release admins.
    const destinations = region("Destinations");
    expect(within(destinations).queryByRole("button")).not.toBeInTheDocument();
  });

  it("reader sees no destination controls", async () => {
    serveDestinations(
      serveRelease(reader, baseRelease({ destinations: [AUSTRALIA, EUROPE] })),
    );
    renderPage();
    await loaded();

    const destinations = region("Destinations");
    expect(within(destinations).getByText("Europe (EU)")).toBeInTheDocument();
    expect(within(destinations).queryByRole("button")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Destinations for / }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("saving a limited entry that ticks every box makes it all", async () => {
    // The server keeps an entry limited when a destination is removed, so this is normal.
    const state = serveRelease(
      admin,
      baseRelease({
        destinations: [AUSTRALIA, EUROPE],
        components: [
          scoped(entry("e3", "Search", person(LEAD_ID, "Lee Lead")), AUSTRALIA, EUROPE),
        ],
      }),
    );
    serveDestinations(state);
    server.use(http.get("/api/v1/components", () => HttpResponse.json([])));
    renderPage();
    await loaded();
    await editSection("components");
    const section = region("Components");
    expect(entryMeta(section, "Search")).toMatch(/ · AU, EU$/);

    await userEvent.click(
      within(section).getByRole("button", { name: "Destinations for Search" }),
    );
    const form = within(section).getByRole("form", { name: "Destinations for Search" });
    expect(within(form).getAllByRole("checkbox", { checked: true })).toHaveLength(2);
    // Untouched, Save still does what the boxes say.
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    await expectNotice("Search destinations saved.");
    expect(state.bodies.at(-1)).toEqual({
      path: "scope-e3",
      body: { all_destinations: true },
    });
    await waitFor(() =>
      expect(entryMeta(section, "Search")).toMatch(/ · All destinations$/),
    );
  });

  it("an open chooser keeps up with a newly added destination", async () => {
    const state = serveRelease(
      admin,
      baseRelease({ destinations: [AUSTRALIA, EUROPE], components: [] }),
    );
    serveDestinations(state, [
      catalogueDestination("Australia", "AU"),
      catalogueDestination("Europe", "EU"),
      catalogueDestination("United States", "US"),
    ]);
    server.use(
      http.get("/api/v1/components", () =>
        HttpResponse.json([catalogueItem("c-new", "Notifications")]),
      ),
    );
    renderPage();
    await loaded();
    await editSection("components", "destinations");
    const form = await within(region("Components")).findByRole("form", {
      name: "Add component",
    });
    await waitFor(() => expect(within(form).getAllByRole("option")).toHaveLength(2));
    await userEvent.click(
      within(form).getByRole("button", { name: "Choose destinations" }),
    );

    const destinations = region("Destinations");
    async function addDestination(label: string) {
      await userEvent.click(
        within(destinations).getByRole("button", { name: "Add destination" }),
      );
      const add = within(destinations).getByRole("form", { name: "Add destination" });
      await userEvent.selectOptions(
        within(add).getByRole("combobox", { name: "Destination" }),
        label,
      );
      await userEvent.click(within(add).getByRole("button", { name: "Add" }));
    }

    // An "all" selection takes in the new destination.
    await addDestination("United States (US)");
    expect(
      await within(form).findByRole("checkbox", { name: "United States (US)" }),
    ).toBeChecked();
    expect(within(form).getAllByRole("checkbox", { checked: true })).toHaveLength(3);
  });

  it("checkboxes show the truth: none ticked goes nowhere", async () => {
    const state = serveRelease(
      admin,
      baseRelease({
        destinations: [AUSTRALIA, EUROPE],
        components: [
          entry("e1", "Billing API", person(ADMIN_ID, "Dev Admin")),
          scoped(entry("e4", "Web App", person(ADMIN_ID, "Dev Admin"))),
        ],
      }),
    );
    serveDestinations(state);
    server.use(http.get("/api/v1/components", () => HttpResponse.json([])));
    renderPage();
    await loaded();
    await editSection("components");
    const section = region("Components");

    // An entry that goes nowhere opens with nothing ticked, and says nothing more about it.
    await userEvent.click(
      within(section).getByRole("button", { name: "Destinations for Web App" }),
    );
    const nowhere = within(section).getByRole("form", {
      name: "Destinations for Web App",
    });
    expect(within(nowhere).queryAllByRole("checkbox", { checked: true })).toHaveLength(0);
    expect(within(nowhere).queryByText(/Saving with nothing ticked/)).toBeNull();
    expect(within(nowhere).queryByText(/Leave all unticked/)).toBeNull();
    // Saving it untouched changes nothing.
    await userEvent.click(within(nowhere).getByRole("button", { name: "Save" }));
    expect(state.bodies).toHaveLength(0);

    // Unticking every box of an "all" entry sends it nowhere.
    await userEvent.click(
      within(section).getByRole("button", { name: "Destinations for Billing API" }),
    );
    const all = within(section).getByRole("form", {
      name: "Destinations for Billing API",
    });
    expect(within(all).getAllByRole("checkbox", { checked: true })).toHaveLength(2);
    await userEvent.click(within(all).getByRole("checkbox", { name: "Australia (AU)" }));
    await userEvent.click(within(all).getByRole("checkbox", { name: "Europe (EU)" }));
    await userEvent.click(within(all).getByRole("button", { name: "Save" }));

    await expectNotice("Billing API destinations saved.");
    expect(state.bodies.at(-1)).toEqual({
      path: "scope-e1",
      body: { all_destinations: false, destination_ids: [] },
    });
    await waitFor(() =>
      expect(entryMeta(section, "Billing API")).toMatch(/ · Goes to no destinations$/),
    );
  });

  it("refuses a partly typed planned date", async () => {
    const state = serveRelease(admin, baseRelease({ destinations: [EUROPE] }));
    serveDestinations(state, [
      catalogueDestination("Australia", "AU"),
      catalogueDestination("Europe", "EU"),
    ]);
    renderPage();
    await loaded();
    await editSection("destinations");
    const section = region("Destinations");
    // jsdom has no partial date entry; a browser reports one as badInput with an empty value.
    const partial = (input: HTMLElement) =>
      Object.defineProperty(input, "validity", {
        configurable: true,
        get: () => ({ badInput: true, valid: false }),
      });

    await userEvent.click(
      within(section).getByRole("button", { name: "Set date for Europe" }),
    );
    const plan = within(section).getByRole("form", { name: "Planned date for Europe" });
    const date = within(plan).getByLabelText("Planned date");
    await userEvent.clear(date);
    partial(date);
    await userEvent.click(within(plan).getByRole("button", { name: "Save" }));
    expect(within(plan).getByText("Enter a full date.")).toBeInTheDocument();
    expect(date).toHaveFocus();
    await userEvent.click(within(plan).getByRole("button", { name: "Cancel" }));

    await userEvent.click(
      within(section).getByRole("button", { name: "Add destination" }),
    );
    const add = within(section).getByRole("form", { name: "Add destination" });
    await userEvent.selectOptions(
      within(add).getByRole("combobox", { name: "Destination" }),
      "Australia (AU)",
    );
    partial(within(add).getByLabelText("Planned date"));
    await userEvent.click(within(add).getByRole("button", { name: "Add" }));
    expect(within(add).getByText("Enter a full date.")).toBeInTheDocument();

    expect(state.bodies).toHaveLength(0);
  });

  it("collapsing Choose destinations forgets the ticks", async () => {
    const state = serveRelease(
      admin,
      baseRelease({ destinations: [AUSTRALIA, EUROPE], components: [] }),
    );
    serveDestinations(state);
    server.use(
      http.get("/api/v1/components", () =>
        HttpResponse.json([catalogueItem("c-new", "Notifications")]),
      ),
      http.post(`${BASE}/components`, async ({ request }) => {
        const body = (await request.json()) as object;
        state.bodies.push({ path: "add-component", body });
        const added = entry("e5", "Notifications", person(ADMIN_ID, "Dev Admin"));
        state.release = { ...state.release, components: [added] };
        return HttpResponse.json(added, { status: 201 });
      }),
    );
    renderPage();
    await loaded();
    await editSection("components");
    const form = await within(region("Components")).findByRole("form", {
      name: "Add component",
    });
    await waitFor(() => expect(within(form).getAllByRole("option")).toHaveLength(2));
    await userEvent.selectOptions(
      within(form).getByRole("combobox", { name: "Component" }),
      "Notifications",
    );
    const chooser = within(form).getByRole("button", { name: "Choose destinations" });
    await userEvent.click(chooser);
    await userEvent.click(within(form).getByRole("checkbox", { name: "Europe (EU)" }));
    await userEvent.click(chooser);
    await userEvent.click(chooser);
    expect(within(form).getByRole("checkbox", { name: "Europe (EU)" })).toBeChecked();
    await userEvent.click(chooser);
    await userEvent.click(within(form).getByRole("button", { name: "Add" }));

    await expectNotice("Notifications added.");
    expect(state.bodies.at(-1)?.body).toEqual({
      component_id: "c-new",
      all_destinations: true,
    });
  });

  it("returns focus to the section heading when Add destination is absent", async () => {
    // An archived destination stays in the release but can't be added back once removed.
    const archived = {
      ...EUROPE,
      destination: { ...EUROPE.destination, is_active: false },
    };
    const state = serveRelease(admin, baseRelease({ destinations: [archived] }));
    serveDestinations(state, [catalogueDestination("Europe", "EU", false)]);
    renderPage();
    await loaded();
    await editSection("destinations");
    const section = region("Destinations");
    await within(section).findByText(
      "Every active destination is already in this release.",
    );

    await userEvent.click(within(section).getByRole("button", { name: "Remove Europe" }));
    const strip = within(section).getByRole("group", { name: "Remove Europe" });
    await userEvent.click(within(strip).getByRole("button", { name: "Remove" }));
    await expectNotice("Europe removed.");
    await waitFor(() =>
      expect(
        within(section).getByRole("heading", { name: "Destinations" }),
      ).toHaveFocus(),
    );
  });

  it("manager sees no destination controls on a cancelled release", async () => {
    serveDestinations(
      serveRelease(
        admin,
        baseRelease({
          status: "cancelled",
          status_reason: "Moved",
          destinations: [AUSTRALIA, EUROPE],
        }),
      ),
    );
    renderPage();
    await loaded();

    const destinations = region("Destinations");
    expect(within(destinations).getByText("Europe (EU)")).toBeInTheDocument();
    expect(within(destinations).queryByRole("button")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /^Destinations for / }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Choose destinations" }),
    ).not.toBeInTheDocument();
  });
});

describe("ReleasePage edit per section", () => {
  const sectionControls = {
    Components: [/^Destinations for /, /^Remove /, /^Add$/],
    Destinations: [/^Set date for /, /^Remove /, /^Add destination$/],
    PRs: [/^Edit (?!PRs)/, /^Remove /, /^Add PR$/],
  } as const;

  function expectNoControls(name: keyof typeof sectionControls) {
    const section = region(name);
    for (const pattern of sectionControls[name]) {
      expect(within(section).queryAllByRole("button", { name: pattern })).toEqual([]);
    }
    expect(within(section).queryAllByRole("combobox")).toEqual([]);
  }

  it("every section starts with content only; Edit reveals its tools and Done hides them", async () => {
    serveDestinations(serveRelease(admin, baseRelease({ destinations: [EUROPE] })));
    server.use(
      http.get("/api/v1/components", () =>
        HttpResponse.json([catalogueItem("c-new", "Notifications")]),
      ),
    );
    renderPage();
    await loaded();

    for (const [name, noun] of [
      ["Components", "components"],
      ["Destinations", "destinations"],
      ["PRs", "PRs"],
    ] as const) {
      const section = region(name);
      expectNoControls(name);
      const toggle = within(section).getByRole("button", { name: `Edit ${noun}` });
      expect(toggle).toHaveTextContent("Edit");
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      const tools = document.getElementById(toggle.getAttribute("aria-controls")!);
      expect(section).toContainElement(tools);

      await userEvent.click(toggle);
      expect(toggle).toHaveAccessibleName(`Done editing ${noun}`);
      expect(toggle).toHaveTextContent("Done");
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      expect(toggle).toHaveFocus();
      for (const pattern of sectionControls[name]) {
        expect(
          (await within(section).findAllByRole("button", { name: pattern })).length,
        ).toBeGreaterThan(0);
      }

      await userEvent.click(toggle);
      expect(toggle).toHaveAccessibleName(`Edit ${noun}`);
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(toggle).toHaveFocus();
      expectNoControls(name);
    }
    // The page head and the danger group are not part of any section's edit mode.
    expect(screen.getByRole("button", { name: "Edit release" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel release" })).toBeInTheDocument();
  });

  it("Done closes an open form, and waits while it has unsaved changes", async () => {
    serveDestinations(serveRelease(admin, baseRelease({ destinations: [EUROPE] })));
    renderPage();
    await loaded();

    // An untouched form just closes.
    const destinations = region("Destinations");
    const editDestinations = within(destinations).getByRole("button", {
      name: "Edit destinations",
    });
    await userEvent.click(editDestinations);
    await userEvent.click(
      within(destinations).getByRole("button", { name: "Set date for Europe" }),
    );
    expect(
      within(destinations).getByRole("form", { name: "Planned date for Europe" }),
    ).toBeInTheDocument();
    await userEvent.click(editDestinations);
    expect(within(destinations).queryByRole("form")).toBeNull();
    expect(editDestinations).toHaveFocus();
    // Reopening edit mode starts clean.
    await userEvent.click(editDestinations);
    expect(within(destinations).queryByRole("form")).toBeNull();

    // A form with changes holds Done until it is saved or cancelled.
    const links = region("PRs");
    const editLinks = within(links).getByRole("button", { name: "Edit PRs" });
    await userEvent.click(editLinks);
    await userEvent.click(within(links).getByRole("button", { name: "Add PR" }));
    const form = within(links).getByRole("form", { name: "Add PR" });
    await userEvent.type(
      within(form).getByRole("textbox", { name: "Pull request link" }),
      "https://github.com",
    );

    expect(editLinks).toHaveAttribute("aria-disabled", "true");
    expect(editLinks).toHaveAccessibleDescription("Save or cancel your changes first.");
    await userEvent.click(editLinks);
    expect(within(links).getByRole("form", { name: "Add PR" })).toBeInTheDocument();
    expect(editLinks).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(editLinks).not.toHaveAttribute("aria-disabled", "true");
    await userEvent.click(editLinks);
    expect(editLinks).toHaveAttribute("aria-expanded", "false");
    expectNoControls("PRs");
  });

  it("shows each Edit only to people who can change something there", async () => {
    // A contributor adds components, so Components has an Edit; the rest are managers'.
    serveRelease(contributor, baseRelease({ destinations: [EUROPE] }));
    server.use(http.get("/api/v1/components", () => HttpResponse.json([])));
    const first = renderPage();
    await loaded();
    expect(
      within(region("Components")).getByRole("button", { name: "Edit components" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit destinations" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit PRs" })).toBeNull();
    first.unmount();

    // Removing an entry is enough on its own, without add_release_components.
    serveRelease(
      { ...contributor, permissions: ["view", "edit_any_release_component"] },
      baseRelease(),
    );
    const second = renderPage();
    await loaded();
    expect(screen.getByRole("button", { name: "Edit components" })).toBeInTheDocument();
    second.unmount();

    // A reader, and anyone on a read-only release, sees no Edit at all.
    serveRelease(reader, baseRelease({ destinations: [EUROPE] }));
    const third = renderPage();
    await loaded();
    expect(
      screen.queryByRole("button", { name: /^Edit (components|destinations|links)$/ }),
    ).toBeNull();
    third.unmount();

    serveRelease(admin, baseRelease({ status: "completed", destinations: [EUROPE] }));
    renderPage();
    await loaded();
    expect(
      screen.queryByRole("button", { name: /^Edit (components|destinations|links)$/ }),
    ).toBeNull();
  });
});

describe("ReleasePage held sections", () => {
  const HELD = "Save or cancel your changes first.";

  function expectHeld(button: HTMLElement) {
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAccessibleDescription(HELD);
  }

  it("a dirty PR form holds the other PR actions and Done", async () => {
    serveRelease(admin);
    renderPage();
    await loaded();
    await editSection("PRs");
    const links = region("PRs");

    await userEvent.click(
      within(links).getByRole("button", { name: "Edit core #11057" }),
    );
    const form = within(links).getByRole("form", { name: "Edit core #11057" });
    await userEvent.type(
      within(form).getByRole("textbox", { name: "Pull request link" }),
      "s",
    );

    for (const name of [
      "Edit core #11057",
      "Remove core #11057",
      "Edit secrets #217",
      "Remove secrets #217",
      "Add PR",
      "Done editing PRs",
    ]) {
      expectHeld(within(links).getByRole("button", { name }));
    }
    // Held buttons don't swap the form out from under the typing.
    await userEvent.click(
      within(links).getByRole("button", { name: "Edit secrets #217" }),
    );
    await userEvent.click(within(links).getByRole("button", { name: "Add PR" }));
    expect(within(links).getByRole("form", { name: "Edit core #11057" })).toBe(form);
    expect(within(links).queryByRole("group")).toBeNull();
    // The dirty form's own buttons stay live.
    expect(within(form).getByRole("button", { name: "Save" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );

    await userEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(
      within(links).getByRole("button", { name: "Edit secrets #217" }),
    ).not.toHaveAttribute("aria-disabled", "true");
    expect(within(links).queryByText(HELD)).toBeNull();
  });

  it("a dirty date or add form holds the other destination actions and Done", async () => {
    serveDestinations(
      serveRelease(admin, baseRelease({ destinations: [AUSTRALIA, EUROPE] })),
      [
        catalogueDestination("Australia", "AU"),
        catalogueDestination("Europe", "EU"),
        catalogueDestination("United States", "US"),
      ],
    );
    renderPage();
    await loaded();
    await editSection("destinations");
    const section = region("Destinations");

    await userEvent.click(
      within(section).getByRole("button", { name: "Set date for Europe" }),
    );
    const form = within(section).getByRole("form", { name: "Planned date for Europe" });
    const date = within(form).getByLabelText("Planned date");
    await userEvent.clear(date);
    await userEvent.type(date, "2026-12-20");

    for (const name of [
      "Set date for Europe",
      "Remove Europe",
      "Set date for Australia",
      "Remove Australia",
      "Add destination",
      "Done editing destinations",
    ]) {
      expectHeld(within(section).getByRole("button", { name }));
    }
    await userEvent.click(
      within(section).getByRole("button", { name: "Set date for Australia" }),
    );
    expect(within(section).getByRole("form", { name: "Planned date for Europe" })).toBe(
      form,
    );
    await userEvent.click(within(form).getByRole("button", { name: "Cancel" }));

    // An add form with a choice made holds Done too.
    await userEvent.click(
      await within(section).findByRole("button", { name: "Add destination" }),
    );
    const add = within(section).getByRole("form", { name: "Add destination" });
    await userEvent.selectOptions(
      within(add).getByRole("combobox", { name: "Destination" }),
      "United States (US)",
    );
    expectHeld(
      within(section).getByRole("button", { name: "Done editing destinations" }),
    );
    expectHeld(within(section).getByRole("button", { name: "Remove Europe" }));
  });

  it("a dirty scope form or picker holds the other component actions and Done", async () => {
    serveDestinations(
      serveRelease(admin, baseRelease({ destinations: [AUSTRALIA, EUROPE] })),
    );
    server.use(
      http.get("/api/v1/components", () =>
        HttpResponse.json([catalogueItem("c-new", "Notifications")]),
      ),
    );
    renderPage();
    await loaded();
    await editSection("components");
    const section = region("Components");
    await within(section).findByRole("form", { name: "Add component" });

    await userEvent.click(
      within(section).getByRole("button", { name: "Destinations for Search" }),
    );
    const form = within(section).getByRole("form", { name: "Destinations for Search" });
    await userEvent.click(within(form).getByRole("checkbox", { name: "Europe (EU)" }));

    for (const name of [
      "Destinations for Search",
      "Remove Search",
      "Destinations for Web App",
      "Remove Billing API",
      "Add",
      "Done editing components",
    ]) {
      expectHeld(within(section).getByRole("button", { name }));
    }
    await userEvent.click(
      within(section).getByRole("button", { name: "Remove Web App" }),
    );
    expect(within(section).getByRole("form", { name: "Destinations for Search" })).toBe(
      form,
    );
    expect(within(section).queryByRole("group", { name: "Remove Web App" })).toBeNull();
    await userEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(
      within(section).getByRole("button", { name: "Done editing components" }),
    ).not.toHaveAttribute("aria-disabled", "true");

    // A chosen but unadded component holds Done; choosing the placeholder again lets go.
    const select = within(section).getByRole("combobox", { name: "Component" });
    await userEvent.selectOptions(select, "Notifications");
    expectHeld(within(section).getByRole("button", { name: "Done editing components" }));
    await userEvent.selectOptions(select, "Choose a component");
    expect(
      within(section).getByRole("button", { name: "Done editing components" }),
    ).not.toHaveAttribute("aria-disabled", "true");

    // A quiet Cancel is the signposted way out: it shows only while the picker holds input.
    const picker = within(section).getByRole("form", { name: "Add component" });
    expect(within(picker).queryByRole("button", { name: "Cancel" })).toBeNull();
    await userEvent.selectOptions(select, "Notifications");
    await userEvent.click(
      within(picker).getByRole("button", { name: "Choose destinations" }),
    );
    await userEvent.click(within(picker).getByRole("checkbox", { name: "Europe (EU)" }));
    await userEvent.click(within(picker).getByRole("button", { name: "Cancel" }));
    expect(select).toHaveValue("");
    expect(select).toHaveFocus();
    expect(within(picker).queryByRole("group", { name: "Destinations" })).toBeNull();
    expect(within(picker).queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(
      within(section).getByRole("button", { name: "Done editing components" }),
    ).not.toHaveAttribute("aria-disabled", "true");

    // Narrowed ticks alone are input too.
    await userEvent.click(
      within(picker).getByRole("button", { name: "Choose destinations" }),
    );
    await userEvent.click(within(picker).getByRole("checkbox", { name: "Europe (EU)" }));
    await userEvent.click(within(picker).getByRole("button", { name: "Cancel" }));
    expect(
      within(picker).getByRole("button", { name: "Choose destinations" }),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("reopening a release starts every section at rest", async () => {
    const state = serveRelease(admin, baseRelease({ destinations: [EUROPE] }));
    serveDestinations(state);
    server.use(
      http.get("/api/v1/components", () => HttpResponse.json([])),
      http.post(`${BASE}/cancel`, () => {
        state.release = {
          ...state.release,
          status: "cancelled",
          status_reason: "x",
          row_version: 4,
        };
        return HttpResponse.json(state.release);
      }),
      http.post(`${BASE}/reopen`, () => {
        state.release = { ...state.release, status: "planning", row_version: 5 };
        return HttpResponse.json(state.release);
      }),
    );
    renderPage();
    await loaded();
    await editSection("PRs", "destinations");

    await userEvent.click(screen.getByRole("button", { name: "Cancel release" }));
    const cancel = screen.getByRole("form", { name: "Cancel release" });
    await userEvent.type(within(cancel).getByRole("textbox", { name: "Reason" }), "x");
    await userEvent.click(within(cancel).getByRole("button", { name: "Cancel release" }));
    await expectNotice("Release cancelled.");

    await userEvent.click(await screen.findByRole("button", { name: "Reopen release" }));
    const reopen = screen.getByRole("form", { name: "Reopen release" });
    await userEvent.type(within(reopen).getByRole("textbox", { name: "Reason" }), "y");
    await userEvent.click(within(reopen).getByRole("button", { name: "Reopen release" }));
    await expectNotice("Release reopened.");

    for (const noun of ["PRs", "destinations"]) {
      expect(await screen.findByRole("button", { name: `Edit ${noun}` })).toHaveAttribute(
        "aria-expanded",
        "false",
      );
    }
  });
});

describe("ReleasePage progress and completion", () => {
  const releaseAdmin = {
    ...meFixture,
    display_name: "Rae Admin",
    role: "release_admin",
    permissions: ["view", "manage_releases", "add_release_components", "update_steps"],
  };
  const opsContributor = {
    ...contributor,
    permissions: [...contributor.permissions, "update_steps"],
  };
  const done = (d: ReleaseDestination, count = 4): ReleaseDestination => ({
    ...d,
    status: "completed",
    done_count: count,
    total_count: count,
    started_at: "2026-12-04T20:00:00Z",
    completed_at: "2026-12-04T21:00:00Z",
  });
  const readyRelease = () =>
    baseRelease({
      status: "in_progress",
      destinations: [done(AUSTRALIA), done(EUROPE, 6)],
      can_complete: true,
      merge_check: "off",
    });
  const COMPLETED_AT = "2026-12-04T22:14:00Z";
  const completedLine = () =>
    screen.findByText(/^Completed/, { selector: ".release-completed" });

  function serveComplete(state: { release: Release; bodies: unknown[] }) {
    server.use(
      http.get("/api/v1/components", () => HttpResponse.json([])),
      http.post(`${BASE}/complete`, async ({ request }) => {
        const body = await request.json();
        state.bodies.push({ path: "complete", body });
        state.release = {
          ...state.release,
          status: "completed",
          can_complete: false,
          merge_check: "off",
          completed_at: COMPLETED_AT,
          completed_by: person(ADMIN_ID, "Rae Admin"),
          row_version: state.release.row_version + 1,
        };
        return HttpResponse.json(state.release);
      }),
    );
  }

  it("destination rows lead with the status pill, the count only while unfinished", async () => {
    const europe: ReleaseDestination = {
      ...EUROPE,
      status: "failed_attention",
      done_count: 3,
      total_count: 20,
      started_at: "2026-12-04T20:00:00Z",
    };
    const us = releaseDestination("rd3", "United States", "US", "2026-12-05");
    serveRelease(
      reader,
      baseRelease({
        status: "in_progress",
        destinations: [AUSTRALIA, europe, done(us, 18)],
      }),
    );
    renderPage();
    await loaded();
    const section = region("Destinations");

    // Status leads each row: the pill first, then the name with its planned date beneath,
    // then the step count only while the destination is unfinished.
    const row = (name: string) =>
      within(section)
        .getAllByRole("listitem")
        .find((li) => li.querySelector(".entry-name")?.textContent === name)!;
    for (const name of ["Australia (AU)", "Europe (EU)", "United States (US)"]) {
      const body = row(name).querySelector(".entry-body")!;
      expect(body.firstElementChild).toHaveClass("status-pill");
    }
    expect(entryMeta(section, "Australia (AU)")).toBe("No planned date");
    expect(within(row("Australia (AU)")).getByText("Not started")).toHaveClass(
      "status-pill",
    );
    expect(row("Australia (AU)").querySelector(".progress-token")).toBeNull();

    expect(entryMeta(section, "Europe (EU)")).toBe(
      `Planned for ${formatPlannedDate("2026-12-04")}`,
    );
    const failed = within(section).getByText("A step failed");
    expect(failed).toHaveClass("status-pill");
    expect(failed).toHaveAttribute("data-tone", "danger");
    expect(row("Europe (EU)")).toHaveTextContent("3/20");
    expect(within(section).getByText("3 of 20 done, a step failed")).toHaveClass(
      "sr-only",
    );
    expect(section.querySelector('[data-mark="failed_attention"]')).not.toBeNull();

    // Done already says it: a finished destination shows no count or check beside its pill.
    const usRow = row("United States (US)");
    expect(within(usRow).getByText("Done")).toHaveAttribute("data-tone", "success");
    expect(usRow.querySelector(".progress-token")).toBeNull();
    expect(usRow).not.toHaveTextContent("18/18");
  });

  it('"Every destination is done." with Mark complete for a Release Admin only', async () => {
    const first = serveRelease(releaseAdmin, readyRelease());
    serveComplete(first);
    const view = renderPage();
    await loaded();
    expect(screen.getByText("Every destination is done.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark complete" })).toBeInTheDocument();
    view.unmount();

    for (const me of [opsContributor, reader]) {
      serveRelease(me, readyRelease());
      const other = renderPage();
      await loaded();
      expect(screen.getByText("Every destination is done.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Mark complete" })).toBeNull();
      other.unmount();
    }
  });

  it('Mark complete then "Completed <time> by <name>." and Reopen for Admins', async () => {
    const state = serveRelease(releaseAdmin, readyRelease());
    serveComplete(state);
    const view = renderPage();
    await loaded();

    await userEvent.click(screen.getByRole("button", { name: "Mark complete" }));
    expect(await completedLine()).toHaveTextContent(
      `Completed ${formatStepTime(COMPLETED_AT)} by Rae Admin.`,
    );
    expect(state.bodies.at(-1)).toEqual({ path: "complete", body: { row_version: 3 } });
    await expectNotice("Release marked complete.");
    expect(screen.queryByText("Every destination is done.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Mark complete" })).toBeNull();
    // Reopen stays Admin-only.
    expect(screen.queryByRole("button", { name: "Reopen release" })).toBeNull();
    view.unmount();

    serveRelease(admin, state.release);
    renderPage();
    await loaded();
    expect(await completedLine()).toHaveTextContent(
      `Completed ${formatStepTime(COMPLETED_AT)} by Rae Admin.`,
    );
    expect(screen.getByRole("button", { name: "Reopen release" })).toBeInTheDocument();
  });

  it("no Mark complete while a step is failed", async () => {
    serveRelease(
      releaseAdmin,
      baseRelease({
        status: "in_progress",
        destinations: [
          done(AUSTRALIA),
          { ...EUROPE, status: "failed_attention", done_count: 5, total_count: 6 },
        ],
        can_complete: false,
        merge_check: "off",
      }),
    );
    renderPage();
    await loaded();
    expect(screen.queryByText("Every destination is done.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Mark complete" })).toBeNull();
  });

  it("a refused Mark complete refetches and says why", async () => {
    const state = serveRelease(releaseAdmin, readyRelease());
    server.use(
      http.get("/api/v1/components", () => HttpResponse.json([])),
      http.post(`${BASE}/complete`, () => {
        // A step failed in the meantime.
        state.release = { ...state.release, can_complete: false };
        return apiError(409, "not_ready", "Every destination must be done first.");
      }),
    );
    renderPage();
    await loaded();

    await userEvent.click(screen.getByRole("button", { name: "Mark complete" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Every destination must be done first.",
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Mark complete" })).toBeNull(),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Every destination must be done first.",
    );
  });

  it("a stale Mark complete offers Reload", async () => {
    serveRelease(releaseAdmin, readyRelease());
    server.use(
      http.get("/api/v1/components", () => HttpResponse.json([])),
      http.post(`${BASE}/complete`, () =>
        apiError(
          409,
          "stale_row_version",
          "This release was changed by someone else. Reload and try again.",
        ),
      ),
    );
    renderPage();
    await loaded();
    await userEvent.click(screen.getByRole("button", { name: "Mark complete" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This release was changed by someone else.");
    expect(within(alert).getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });

  it("on the Runbook tab the completion panel follows the last phase", async () => {
    const state = serveRelease(releaseAdmin, readyRelease());
    server.use(
      http.get("/api/v1/components", () => HttpResponse.json([])),
      http.get(`${BASE}/runbook`, () =>
        HttpResponse.json({
          destinations: state.release.destinations.map((d) => ({
            ...d,
            phases: { pre_deployment: [], deployment: [], post_deployment: [] },
          })),
        }),
      ),
      http.post(`${BASE}/complete`, () =>
        apiError(409, "not_ready", "Every destination must be done first."),
      ),
    );
    renderPage();
    await loaded();
    const pageTabs = screen.getByRole("tablist", { name: "Release 2523" });
    const completion = () => screen.getByRole("region", { name: "Completion" });
    const follows = (a: Node, b: Node) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

    // Overview: under the page head, above the tabs.
    expect(follows(completion(), pageTabs)).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Mark complete" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Every destination must be done first.",
    );

    // Runbook: after the destination's last phase, so it never pushes the steps down.
    const runbookTab = screen.getByRole("tab", { name: "Runbook" });
    await userEvent.click(runbookTab);
    const panel = screen.getByRole("tabpanel", { name: "Runbook" });
    const lastPhase = await within(panel).findByRole("region", {
      name: "Post-deployment",
    });
    expect(screen.getAllByRole("region", { name: "Completion" })).toHaveLength(1);
    expect(panel).toContainElement(completion());
    expect(follows(lastPhase, completion())).toBe(true);
    // The refusal moves with it, and moving does not take focus from the tab.
    expect(within(panel).getByRole("alert")).toHaveTextContent(
      "Every destination must be done first.",
    );
    expect(runbookTab).toHaveFocus();

    // History: back under the head.
    await userEvent.click(screen.getByRole("tab", { name: "History" }));
    expect(follows(completion(), pageTabs)).toBe(true);
  });

  it("history describes ticks and completion without naming who", async () => {
    serveRelease(reader, baseRelease({ status: "completed" }));
    const event = (id: number, action: string, changes: object): AuditEvent => ({
      id,
      action,
      actor: { id: ADMIN_ID, display_name: "Dev Admin" },
      subject: null,
      changes: changes as AuditEvent["changes"],
      entity_type: "release",
      entity_id: "r-1",
      entity_label: "2523",
      release_id: "r-1",
      occurred_at: "2026-12-04T22:00:00Z",
    });
    server.use(
      http.get(`${BASE}/history`, () =>
        HttpResponse.json({
          items: [
            event(4, "release.completed", {
              status: { from: "in_progress", to: "completed" },
            }),
            event(3, "release.step_status_changed", {
              step: "Flush CDN cache",
              destination: "Europe",
              status: { from: "in_progress", to: "failed" },
              reason: "403 from API",
            }),
            event(2, "release.step_status_changed", {
              step: "Backup",
              destination: "Europe",
              status: { from: "not_started", to: "done" },
            }),
            event(1, "release.started", {
              status: { from: "planning", to: "in_progress" },
            }),
          ],
          next_cursor: null,
        }),
      ),
    );
    renderPage();
    await loaded();
    await userEvent.click(screen.getByRole("tab", { name: "History" }));
    const panel = screen.getByRole("tabpanel", { name: "History" });
    await within(panel).findByText("Release 2523 marked complete");
    const sentences = within(panel)
      .getAllByRole("rowheader")
      .map((th) => th.textContent);
    expect(sentences).toEqual([
      "Release 2523 marked complete",
      'Step "Flush CDN cache" failed in Europe: 403 from API',
      'Step "Backup" done in Europe',
      "Release 2523 started",
    ]);
    for (const sentence of sentences) expect(sentence).not.toContain("Dev Admin");
    expect(panel).not.toHaveTextContent(/release\.\w+/);
  });
});

describe("ReleasePage links into a destination's runbook", () => {
  /** Australia then Europe, each with an empty runbook. */
  function serveTwoRunbooks() {
    const state = serveRelease(admin, baseRelease({ destinations: [AUSTRALIA, EUROPE] }));
    serveDestinations(state);
    server.use(
      http.get(`${BASE}/runbook`, () =>
        HttpResponse.json({
          destinations: state.release.destinations.map((d) => ({
            ...d,
            phases: { pre_deployment: [], deployment: [], post_deployment: [] },
          })),
        }),
      ),
    );
  }
  const search = () => screen.getByTestId("location-search").textContent;
  const pageTab = (name: string) => screen.getByRole("tab", { name });
  const destinationTab = async (code: string) =>
    within(await screen.findByRole("tablist", { name: "Destinations" })).getByRole(
      "tab",
      {
        name: new RegExp(`\\(${code}\\)`),
      },
    );

  it("a destination's name opens its runbook", async () => {
    serveTwoRunbooks();
    renderPage();
    await loaded();

    await userEvent.click(
      within(region("Destinations")).getByRole("link", { name: "Europe (EU)" }),
    );

    expect(pageTab("Runbook")).toHaveAttribute("aria-selected", "true");
    expect(await destinationTab("EU")).toHaveAttribute("aria-selected", "true");
    expect(search()).toBe("?tab=runbook&destination=EU");
    // The link's panel is now hidden, so focus lands on the tab that was opened.
    expect(pageTab("Runbook")).toHaveFocus();
  });

  it("opens the tab and destination the address names", async () => {
    serveTwoRunbooks();
    renderPage("/releases/2523?tab=runbook&destination=EU");
    await loaded();

    expect(pageTab("Runbook")).toHaveAttribute("aria-selected", "true");
    expect(await destinationTab("EU")).toHaveAttribute("aria-selected", "true");
  });

  it("falls back to Overview and the first destination for names it doesn't know", async () => {
    serveTwoRunbooks();
    renderPage("/releases/2523?tab=nope&destination=ZZ");
    await loaded();

    expect(pageTab("Overview")).toHaveAttribute("aria-selected", "true");
    await userEvent.click(pageTab("Runbook"));
    expect(await destinationTab("AU")).toHaveAttribute("aria-selected", "true");
  });

  it("keeps the address in step with the tabs", async () => {
    serveTwoRunbooks();
    renderPage();
    await loaded();
    expect(search()).toBe("");

    await userEvent.click(pageTab("Runbook"));
    expect(search()).toBe("?tab=runbook");
    await userEvent.click(await destinationTab("EU"));
    expect(search()).toBe("?tab=runbook&destination=EU");
    // Overview is the default, so it leaves no tab in the address.
    await userEvent.click(pageTab("Overview"));
    expect(search()).toBe("?destination=EU");
  });
  // The address changes as a router transition, which React may defer. A tab must answer the click
  // itself: a lag leaves the old panel (and its same-named buttons) on screen for a moment.
  it("switches tabs within the click, not a moment after it", async () => {
    serveTwoRunbooks();
    renderPage();
    await loaded();
    await userEvent.click(pageTab("Runbook"));
    const eu = await destinationTab("EU");

    // Outside act(), which would flush deferred work before the check.
    const actEnvironment = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
      .IS_REACT_ACT_ENVIRONMENT;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
      false;
    try {
      eu.click();
      // An urgent update lands in the microtask after the click; a transition comes later.
      await Promise.resolve();
      expect(eu).toHaveAttribute("aria-selected", "true");
      pageTab("History").click();
      await Promise.resolve();
      expect(pageTab("History")).toHaveAttribute("aria-selected", "true");
    } finally {
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
        actEnvironment;
    }
    // The address follows.
    await waitFor(() => expect(search()).toBe("?tab=history&destination=EU"));
  });
});
