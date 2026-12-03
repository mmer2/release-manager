import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import type { components } from "../api/schema";
import { App } from "../app/App";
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
    is_active: isActive,
  },
  added_by: addedBy,
  added_at: "2026-11-20T10:00:00Z",
  all_destinations: true,
  destinations: [],
});

const baseRelease = (overrides: Partial<Release> = {}): Release => ({
  version: "2523",
  status: "planning",
  git_branch: "release/2523",
  summary_md: "Ships the **billing** fixes.",
  links: [
    { id: "l1", label: "Sprint board", url: "https://jira.example.com/board/1" },
    { id: "l2", label: "Release notes", url: "https://wiki.example.com/2523" },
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
  updated_at: "2026-11-18T09:00:00Z",
  row_version: 3,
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
  is_active,
  row_version: 1,
  created_at: "2026-10-01T09:00:00Z",
});

const apiError = (status: number, code: string, message: string, fields?: object[]) =>
  HttpResponse.json({ error: { code, message, fields } }, { status });

const BASE = "/api/v1/releases/2523";

/** A release the handlers read and write, so the page sees its own writes after a refetch. */
function serveRelease(me: object, initial: Release = baseRelease()) {
  const state = { release: initial, bodies: [] as { path: string; body: unknown }[] };
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json(me)),
    http.get(BASE, () => HttpResponse.json(state.release)),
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

describe("ReleasePage", () => {
  it("shows overview with rendered summary and links", async () => {
    serveRelease(admin);
    renderPage();
    await loaded();

    expect(screen.getByText("Planning")).toBeInTheDocument();
    expect(screen.getByText("release/2523")).toBeInTheDocument();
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

    const links = region("Links");
    expect(within(links).getByRole("link", { name: "Sprint board" })).toHaveAttribute(
      "href",
      "https://jira.example.com/board/1",
    );
    expect(
      within(links).getByRole("link", { name: "Release notes" }),
    ).toBeInTheDocument();

    const list = within(region("Components")).getAllByRole("listitem");
    expect(list.map((li) => li.querySelector(".entry-name")?.textContent)).toEqual([
      "Billing API",
      "Legacy Reports (archived)",
      "Search",
      "Web App",
    ]);
    expect(list[0]).toHaveTextContent(/Added by Cara Contributor · /);
  });

  it("renders links safely", async () => {
    serveRelease(
      admin,
      baseRelease({
        summary_md: "See [this](javascript:alert(1)) and <b>bold</b>.",
        links: [
          {
            id: "l1",
            label: "<img src=x onerror=alert(1)>",
            url: "https://ok.example.com",
          },
          { id: "l2", label: "Sneaky", url: "javascript:alert(1)" },
        ],
      }),
    );
    renderPage();
    await loaded();

    const summary = region("Summary");
    expect(within(summary).queryByRole("link")).not.toBeInTheDocument();
    expect(summary.querySelector("b")).toBeNull();

    const links = region("Links");
    const safe = within(links).getByRole("link", {
      name: "<img src=x onerror=alert(1)>",
    });
    expect(safe).toHaveAttribute("target", "_blank");
    expect(safe).toHaveAttribute("rel", "noopener noreferrer");
    expect(links.querySelector("img")).toBeNull();
    // A URL that isn't http(s) is shown, never followed.
    expect(within(links).queryByRole("link", { name: "Sneaky" })).not.toBeInTheDocument();
    expect(within(links).getByText("Sneaky")).toBeInTheDocument();
  });

  it("edits branch and summary", async () => {
    const state = serveRelease(admin);
    server.use(
      http.patch(BASE, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        state.bodies.push({ path: "patch", body });
        state.release = {
          ...state.release,
          git_branch: body.git_branch as string,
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
    const branch = within(form).getByRole("textbox", { name: "Git branch" });
    await userEvent.clear(branch);
    await userEvent.type(branch, "release/2523-hotfix");
    const summary = within(form).getByRole("textbox", { name: "Summary" });
    await userEvent.clear(summary);
    await userEvent.type(summary, "Now with *search*.");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    await expectNotice("Release saved.");
    expect(state.bodies.at(-1)?.body).toEqual({
      row_version: 3,
      git_branch: "release/2523-hotfix",
      summary_md: "Now with *search*.",
    });
    expect(screen.queryByRole("form", { name: "Edit release" })).not.toBeInTheDocument();
    expect(await screen.findByText("release/2523-hotfix")).toBeInTheDocument();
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
    await userEvent.type(within(form).getByRole("textbox", { name: "Git branch" }), "-x");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    const alert = await within(form).findByRole("alert");
    expect(alert).toHaveTextContent(
      "This release was changed by someone else. Reload and try again.",
    );
    state.release = { ...state.release, git_branch: "release/2523-b", row_version: 5 };
    await userEvent.click(within(alert).getByRole("button", { name: "Reload" }));
    expect(await screen.findByText("release/2523-b")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Edit release" })).not.toBeInTheDocument();
  });

  it("adds and removes a link", async () => {
    const state = serveRelease(admin);
    server.use(
      http.post(`${BASE}/links`, async ({ request }) => {
        const body = (await request.json()) as { label: string; url: string };
        state.bodies.push({ path: "add-link", body });
        const link = { id: "l3", ...body };
        state.release = { ...state.release, links: [...state.release.links, link] };
        return HttpResponse.json(link, { status: 201 });
      }),
      http.patch(`${BASE}/links/l3`, async ({ request }) => {
        const body = (await request.json()) as { label?: string; url?: string };
        state.bodies.push({ path: "edit-link", body });
        state.release = {
          ...state.release,
          links: state.release.links.map((l) => (l.id === "l3" ? { ...l, ...body } : l)),
        };
        return HttpResponse.json(state.release.links.find((l) => l.id === "l3"));
      }),
      http.delete(`${BASE}/links/l3`, () => {
        state.bodies.push({ path: "remove-link", body: null });
        state.release = {
          ...state.release,
          links: state.release.links.filter((l) => l.id !== "l3"),
        };
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderPage();
    await loaded();
    const links = region("Links");

    await userEvent.click(within(links).getByRole("button", { name: "Add link" }));
    const add = within(links).getByRole("form", { name: "Add link" });
    await userEvent.type(within(add).getByRole("textbox", { name: "Label" }), "Pipeline");
    await userEvent.type(
      within(add).getByRole("textbox", { name: "URL" }),
      "https://dev.example.com/p/9",
    );
    await userEvent.click(within(add).getByRole("button", { name: "Add link" }));

    await expectNotice("Link added.");
    expect(state.bodies.at(-1)?.body).toEqual({
      label: "Pipeline",
      url: "https://dev.example.com/p/9",
    });
    expect(
      await within(links).findByRole("link", { name: "Pipeline" }),
    ).toBeInTheDocument();

    await userEvent.click(within(links).getByRole("button", { name: "Edit Pipeline" }));
    const edit = within(links).getByRole("form", { name: "Edit Pipeline" });
    const label = within(edit).getByRole("textbox", { name: "Label" });
    await userEvent.clear(label);
    await userEvent.type(label, "Build pipeline");
    await userEvent.click(within(edit).getByRole("button", { name: "Save" }));
    await expectNotice("Link saved.");
    expect(state.bodies.at(-1)?.body).toEqual({ label: "Build pipeline" });

    await userEvent.click(
      await within(links).findByRole("button", { name: "Remove Build pipeline" }),
    );
    const strip = within(links).getByRole("group", { name: "Remove Build pipeline" });
    expect(strip).toHaveTextContent('Remove "Build pipeline" from this release?');
    await userEvent.click(within(strip).getByRole("button", { name: "Remove" }));

    await expectNotice("Link removed.");
    await waitFor(() =>
      expect(
        within(links).queryByRole("link", { name: "Build pipeline" }),
      ).not.toBeInTheDocument(),
    );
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
    await userEvent.click(within(section).getByRole("button", { name: "Add" }));

    await expectNotice("Notifications added.");
    expect(state.bodies.at(-1)?.body).toEqual({ component_id: "c-new" });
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
    const section = region("Components");

    const removes = within(section).getAllByRole("button", { name: /^Remove / });
    expect(removes.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Remove Billing API",
    ]);
    // No release-level controls for a contributor.
    expect(
      screen.queryByRole("button", { name: "Edit release" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add link" })).not.toBeInTheDocument();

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
    expect(screen.queryByRole("button", { name: "Add link" })).not.toBeInTheDocument();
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
    await screen.findByRole("link", { name: "Sprint board" });

    for (const name of [
      "Edit release",
      "Add link",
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

  it("holds link writes while the release draft has unsaved changes", async () => {
    const state = serveRelease(admin);
    server.use(
      http.get("/api/v1/components", () => HttpResponse.json([])),
      http.post(`${BASE}/links`, async ({ request }) => {
        const body = (await request.json()) as { label: string; url: string };
        const link = { id: "l3", ...body };
        state.release = {
          ...state.release,
          links: [...state.release.links, link],
          row_version: state.release.row_version + 1,
        };
        return HttpResponse.json(link, { status: 201 });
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

    await userEvent.click(screen.getByRole("button", { name: "Edit release" }));
    const form = screen.getByRole("form", { name: "Edit release" });

    // Untouched, the form doesn't hold anything; a link write bumps row_version under it.
    const links = region("Links");
    await userEvent.click(within(links).getByRole("button", { name: "Add link" }));
    const add = within(links).getByRole("form", { name: "Add link" });
    await userEvent.type(within(add).getByRole("textbox", { name: "Label" }), "Pipeline");
    await userEvent.type(
      within(add).getByRole("textbox", { name: "URL" }),
      "https://dev.example.com/p/9",
    );
    await userEvent.click(within(add).getByRole("button", { name: "Add link" }));
    await expectNotice("Link added.");
    expect(screen.getByRole("form", { name: "Edit release" })).toBe(form);

    const summary = within(form).getByRole("textbox", { name: "Summary" });
    await userEvent.clear(summary);
    await userEvent.type(summary, "Draft that must survive.");

    for (const name of ["Add link", "Edit Sprint board", "Remove Sprint board"]) {
      const button = within(links).getByRole("button", { name });
      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button).toHaveAccessibleDescription("Save or cancel your changes first.");
    }
    const cancel = screen.getByRole("button", { name: "Cancel release" });
    expect(cancel).toHaveAttribute("aria-disabled", "true");
    expect(cancel).toHaveAccessibleDescription("Save or cancel your changes first.");
    await userEvent.click(within(links).getByRole("button", { name: "Add link" }));
    expect(
      within(links).queryByRole("form", { name: "Add link" }),
    ).not.toBeInTheDocument();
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
    expect(within(links).getByRole("button", { name: "Add link" })).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("admin sees Remove on other users' entries", async () => {
    serveRelease(admin);
    server.use(http.get("/api/v1/components", () => HttpResponse.json([])));
    renderPage();
    await loaded();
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
