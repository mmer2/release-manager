import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { components } from "../api/schema";
import { App } from "../app/App";
import { renderWithProviders } from "../test/render";
import { meFixture, server } from "../test/server";
import { ReleasesPage } from "./ReleasesPage";

type Summary = components["schemas"]["ReleaseSummaryOut"];
type Release = components["schemas"]["ReleaseOut"];

const releaseAdmin = {
  ...meFixture,
  role: "release_admin",
  permissions: ["manage_releases", "add_release_components", "view"],
};
const reader = { ...meFixture, role: "reader", permissions: ["view"] };

const summary = (overrides: Partial<Summary>): Summary => ({
  version: "2521",
  status: "planning",
  git_branch: "",
  component_count: 0,
  created_at: "2026-11-03T09:00:00Z",
  updated_at: "2026-11-03T09:00:00Z",
  ...overrides,
});

// Newest first, as the server returns them.
const releases: Summary[] = [
  summary({
    version: "2523",
    status: "planning",
    git_branch: "release/2523",
    component_count: 3,
    created_at: "2026-12-01T09:00:00Z",
  }),
  summary({
    version: "2522",
    status: "cancelled",
    git_branch: "release/2522",
    component_count: 1,
    created_at: "2026-11-17T09:00:00Z",
  }),
  summary({ version: "2521", status: "in_progress", component_count: 0 }),
];

function signedIn(me: object, list: Summary[] = releases) {
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json(me)),
    http.get("/api/v1/releases", () => HttpResponse.json(list)),
  );
}

const apiError = (status: number, code: string, message: string) =>
  HttpResponse.json({ error: { code, message } }, { status });

// "Create release" names both the opener and the submit button; the submit sits in the form.
const submitCreate = () =>
  userEvent.click(
    within(screen.getByRole("form", { name: "Create release" })).getByRole("button", {
      name: "Create release",
    }),
  );

const rowOf = (version: string) =>
  screen.getByRole("rowheader", { name: version }).closest("tr") as HTMLElement;

describe("ReleasesPage", () => {
  it("lists releases newest first with status as words", async () => {
    signedIn(releaseAdmin);
    renderWithProviders(<ReleasesPage />);
    await screen.findByRole("rowheader", { name: "2523" });

    const versions = screen.getAllByRole("rowheader").map((th) => th.textContent);
    expect(versions).toEqual(["2523", "2522", "2521"]);
    expect(screen.getByRole("link", { name: "2523" })).toHaveAttribute(
      "href",
      "/releases/2523",
    );
    expect(rowOf("2523")).toHaveTextContent("Planning");
    expect(rowOf("2522")).toHaveTextContent("Cancelled");
    expect(rowOf("2521")).toHaveTextContent("In progress");
    expect(rowOf("2523")).toHaveTextContent("release/2523");
    // Cancelled releases stay in place, desaturated.
    expect(rowOf("2522")).toHaveClass("row-inactive");
    expect(rowOf("2523")).not.toHaveClass("row-inactive");
  });

  it("component counts read naturally", async () => {
    signedIn(releaseAdmin);
    renderWithProviders(<ReleasesPage />);
    await screen.findByRole("rowheader", { name: "2523" });
    expect(rowOf("2523")).toHaveTextContent("3 components");
    expect(rowOf("2522")).toHaveTextContent("1 component");
    expect(rowOf("2522")).not.toHaveTextContent("1 components");
    expect(rowOf("2521")).toHaveTextContent("No components");
  });

  it("an empty branch reads No branch, as a gap", async () => {
    signedIn(releaseAdmin);
    renderWithProviders(<ReleasesPage />);
    await screen.findByRole("rowheader", { name: "2523" });
    const empty = within(rowOf("2521")).getByText("No branch");
    expect(empty).toHaveClass("cell-unset");
    expect(within(rowOf("2523")).getByText("release/2523")).not.toHaveClass("cell-unset");
  });

  it("the search count agrees with a single release", async () => {
    signedIn(releaseAdmin, [releases[0]]);
    renderWithProviders(<ReleasesPage />);
    await screen.findByRole("rowheader", { name: releases[0].version });
    await userEvent.type(screen.getByRole("searchbox", { name: "Search releases" }), "2");
    expect(screen.getByText("Showing 1 of 1 release")).toBeInTheDocument();
  });

  it("searches by version", async () => {
    signedIn(releaseAdmin);
    renderWithProviders(<ReleasesPage />);
    await screen.findByRole("rowheader", { name: "2523" });

    const search = screen.getByRole("searchbox", { name: "Search releases" });
    await userEvent.type(search, "2522");
    expect(screen.getAllByRole("rowheader").map((th) => th.textContent)).toEqual([
      "2522",
    ]);
    expect(screen.getByText("Showing 1 of 3 releases")).toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    expect(search).toHaveValue("");
    expect(screen.getAllByRole("rowheader")).toHaveLength(3);

    await userEvent.type(search, "9999");
    expect(screen.getByText("No releases match “9999”")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(screen.getAllByRole("rowheader")).toHaveLength(3);
  });

  it("creates a release and opens it", async () => {
    signedIn(releaseAdmin);
    let sent: Record<string, string> | null = null;
    server.use(
      http.post("/api/v1/releases", async ({ request }) => {
        sent = (await request.json()) as Record<string, string>;
        const created: Release = {
          version: "2524",
          status: "planning",
          git_branch: "release/2524",
          summary_md: sent.summary_md,
          links: [],
          components: [],
          destinations: [],
          status_reason: null,
          created_at: "2026-12-02T09:00:00Z",
          created_by: { id: meFixture.id, display_name: "Dev Admin" },
          updated_at: "2026-12-02T09:00:00Z",
          row_version: 1,
        };
        return HttpResponse.json(created, { status: 201 });
      }),
    );
    renderWithProviders(<ReleasesPage />, "/releases");
    await userEvent.click(await screen.findByRole("button", { name: "Create release" }));

    const version = screen.getByLabelText("Version");
    expect(version).toHaveFocus();
    expect(
      screen.getByText(
        "Letters, numbers, dots, dashes or underscores. It can't be changed later.",
      ),
    ).toBeInTheDocument();
    await userEvent.type(version, " 2524 ");
    await userEvent.type(screen.getByLabelText("Git branch"), "release/2524");
    await userEvent.type(screen.getByLabelText("Summary"), "Ships **billing**.");
    await userEvent.click(screen.getByRole("tab", { name: "Preview" }));
    expect(screen.getByText("billing").tagName).toBe("STRONG");
    await submitCreate();

    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent("/releases/2524"),
    );
    expect(sent).toEqual({
      version: "2524",
      git_branch: "release/2524",
      summary_md: "Ships **billing**.",
    });
  });

  it("shows version_taken on the Version field", async () => {
    signedIn(releaseAdmin);
    server.use(
      http.post("/api/v1/releases", () =>
        apiError(409, "version_taken", "Release 2523 already exists."),
      ),
    );
    renderWithProviders(<ReleasesPage />, "/releases");
    await userEvent.click(await screen.findByRole("button", { name: "Create release" }));
    await userEvent.type(screen.getByLabelText("Version"), "2523");
    await submitCreate();

    expect(await screen.findByText("Release 2523 already exists.")).toBeInTheDocument();
    const version = screen.getByLabelText("Version");
    expect(version).toHaveAttribute("aria-invalid", "true");
    expect(version).toHaveFocus();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/releases$/);
  });

  it("a repeated blank submit brings focus back to Version", async () => {
    signedIn(releaseAdmin);
    renderWithProviders(<ReleasesPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Create release" }));
    await submitCreate();
    const version = screen.getByLabelText("Version");
    expect(version).toHaveAttribute("aria-invalid", "true");
    expect(
      screen.getByText("Use 1–32 letters, numbers, dots, dashes or underscores."),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByLabelText("Git branch"));
    await submitCreate();
    expect(version).toHaveFocus();
  });

  it("Create release only with manage_releases", async () => {
    signedIn(reader);
    const first = renderWithProviders(<ReleasesPage />);
    await screen.findByRole("rowheader", { name: "2523" });
    expect(screen.queryByRole("button", { name: "Create release" })).toBeNull();
    first.unmount();

    signedIn(releaseAdmin);
    renderWithProviders(<ReleasesPage />);
    expect(
      await screen.findByRole("button", { name: "Create release" }),
    ).toBeInTheDocument();
  });

  it("explains the empty list to whoever is looking", async () => {
    signedIn(reader, []);
    const first = renderWithProviders(<ReleasesPage />);
    expect(await screen.findByText("No releases yet.")).toBeInTheDocument();
    expect(
      screen.getByText("Releases appear here once a Release Admin creates one."),
    ).toBeInTheDocument();
    first.unmount();

    signedIn(releaseAdmin, []);
    renderWithProviders(<ReleasesPage />);
    expect(
      await screen.findByText(
        "Create the first release to start tracking what it ships.",
      ),
    ).toBeInTheDocument();
  });

  it("Releases is the first nav item for everyone", async () => {
    signedIn(reader);
    const first = renderWithProviders(<App />, "/");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const links = within(nav)
      .getAllByRole("link")
      .map((a) => a.textContent);
    // Home is the shell's own link; Releases leads the feature items.
    expect(links).toEqual(["Home", "Releases"]);
    const index = screen.getByRole("list", { name: "Where to go" });
    expect(within(index).getAllByRole("link")[0]).toHaveTextContent("Releases");
    first.unmount();

    signedIn(meFixture);
    renderWithProviders(<App />, "/");
    const adminNav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(adminNav).getAllByRole("link")[1]).toHaveTextContent("Releases");
    expect(within(adminNav).getByRole("link", { name: "Releases" })).toHaveAttribute(
      "href",
      "/releases",
    );
  });
});
