import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../app/App";
import { RELEASES_KEY, type ReleaseSummary } from "../releases/api";
import { renderWithProviders } from "../test/render";
import { meFixture, server } from "../test/server";

const releaseAdmin = {
  ...meFixture,
  role: "release_admin",
  permissions: ["manage_releases", "view"],
};
const reader = { ...meFixture, role: "reader", permissions: ["view"] };
const priya = { id: "u-priya", display_name: "Priya Shah" };

type Destination = ReleaseSummary["destinations"][number];

const dest = (
  code: string,
  planned_on: string | null,
  overrides: Partial<Destination> = {},
): Destination => ({
  code,
  planned_on,
  status: "not_started",
  done_count: 0,
  total_count: 12,
  ...overrides,
});

const release = (
  version: string,
  overrides: Partial<ReleaseSummary> = {},
): ReleaseSummary => ({
  version,
  branch: version,
  status: "planning",
  owner: priya,
  component_count: 1,
  unmerged_pr_count: 0,
  created_at: "2026-12-01T09:00:00Z",
  updated_at: "2026-12-01T09:00:00Z",
  completed_at: null,
  destinations: [],
  ...overrides,
});

const running = release("2931", {
  status: "in_progress",
  destinations: [
    dest("AU", "2027-01-05", { status: "failed_attention", done_count: 4 }),
    dest("EU", "2027-01-05", { status: "completed", done_count: 12 }),
    dest("US", "2027-01-06"),
  ],
});
const releases = [
  release("2940", {
    destinations: [dest("AU", null), dest("EU", "2027-01-19")],
  }),
  release("2939", { destinations: [dest("AU", "2027-01-04")] }),
  release("2932", { status: "ready", destinations: [dest("EU", "2027-01-07")] }),
  running,
  release("2925", { destinations: [dest("US", "2026-12-22")] }),
  release("2920", { status: "completed", completed_at: "2026-12-20T09:00:00Z" }),
  release("2800", { status: "completed", completed_at: "2026-01-20T09:00:00Z" }),
  release("2919", { status: "cancelled" }),
];

function signedIn(me: object = reader, list: ReleaseSummary[] = releases) {
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json(me)),
    http.get("/api/v1/releases", () => HttpResponse.json(list)),
    http.get("/api/v1/releases/owner-candidates", () => HttpResponse.json([])),
    http.get("/api/v1/destinations", () => HttpResponse.json([])),
    http.get("/api/v1/components", () => HttpResponse.json([])),
  );
}

const open = () => renderWithProviders(<App />, "/");
const heading = (name: string) => screen.findByRole("heading", { level: 2, name });
const region = (name: string) => screen.findByRole("region", { name });

/** Whether the screen is narrow: jsdom has no matchMedia of its own. */
function screenIs(narrow: boolean) {
  vi.stubGlobal("matchMedia", (media: string) => ({
    media,
    matches: narrow,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

/** The browser's Back button, and the state a reload would bring back. */
function History() {
  const navigate = useNavigate();
  const { state } = useLocation();
  return (
    <>
      <button type="button" onClick={() => navigate(-1)}>
        Browser back
      </button>
      <output data-testid="state">{JSON.stringify(state)}</output>
    </>
  );
}

const openWithHistory = () =>
  renderWithProviders(
    <>
      <App />
      <History />
    </>,
    "/",
  );
const goBack = () =>
  userEvent.click(screen.getByRole("button", { name: "Browser back" }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2027, 0, 5, 12));
  screenIs(false);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("HomePage", () => {
  it("counts releases by status, each opening the releases it counted", async () => {
    signedIn();
    open();
    const counts = await screen.findByRole("list", { name: "Releases by status" });
    expect(
      within(counts)
        .getAllByRole("link")
        .map((a) => [a.textContent, a.getAttribute("href")]),
    ).toEqual([
      ["5 open", "/releases?status=open"],
      ["3 in planning", "/releases?status=planning"],
      ["1 ready", "/releases?status=ready"],
      ["1 in progress", "/releases?status=in_progress"],
      ["1 completed in the last 90 days", "/releases?status=completed&since=90d"],
    ]);
    await userEvent.click(within(counts).getByRole("link", { name: "5 open" }));
    await screen.findByRole("table", { name: "Releases" });
    expect(screen.getAllByRole("rowheader")).toHaveLength(5);
  });

  it("shows a count of nothing as zero", async () => {
    signedIn(reader, [release("2940")]);
    open();
    expect(await screen.findByRole("link", { name: "0 ready" })).toBeInTheDocument();
  });

  it("shows a running release with every destination, a failed step included", async () => {
    signedIn();
    open();
    const section = await region("In progress");
    expect(within(section).getByRole("link", { name: "Release 2931" })).toHaveAttribute(
      "href",
      "/releases/2931?tab=runbook",
    );
    const rows = within(section).getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent("AU");
    expect(within(rows[0]).getByText("4/12")).toBeInTheDocument();
    expect(within(rows[0]).getByText("A step failed")).toHaveClass("status-pill");
    expect(within(rows[1]).getByText("Done")).toHaveClass("status-pill");
    expect(within(rows[2]).getByText("Not started")).toHaveClass("status-pill");
  });

  it("leaves In progress out while nothing is running", async () => {
    signedIn(reader, [release("2940")]);
    open();
    await heading("Release calendar");
    expect(screen.queryByRole("heading", { name: "In progress" })).toBeNull();
  });

  it("puts each planned destination on its day", async () => {
    signedIn();
    open();
    const table = await screen.findByRole("table", { name: "Release calendar" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((h) => h.textContent),
    ).toEqual(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]);
    const cells = within(table).getAllByRole("cell");
    expect(cells).toHaveLength(15);

    // Before a release starts, its own status; once it runs, the destination's.
    expect(cells[0]).toHaveTextContent("2939");
    expect(within(cells[0]).getByText("Planning")).toHaveClass("status-pill");
    expect(within(cells[0]).getByText("Date has passed")).toBeInTheDocument();
    expect(cells[1]).toHaveTextContent(/^Today/);
    expect(within(cells[1]).getAllByRole("listitem")).toHaveLength(2);
    expect(within(cells[1]).getByText("A step failed")).toHaveClass("status-pill");
    expect(within(cells[1]).queryByText("Date has passed")).toBeNull();
    expect(within(cells[3]).getByText("Ready")).toHaveClass("status-pill");
    expect(within(cells[3]).getByRole("link", { name: "2932" })).toHaveAttribute(
      "href",
      "/releases/2932",
    );
    expect(screen.queryByRole("list", { name: "Release calendar" })).toBeNull();
  });

  const calendarDates = () =>
    within(screen.getByRole("table", { name: "Release calendar" }))
      .getAllByRole("cell")
      .map((cell) => cell.querySelector("time")!.dateTime);
  const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

  it("moves back and forward a week at a time, and returns to today", async () => {
    signedIn();
    open();
    await heading("Release calendar");
    expect(calendarDates()[0]).toBe("2027-01-04");
    expect(screen.queryByRole("button", { name: "Today" })).toBeNull();

    await press("Previous week");
    expect(calendarDates()[0]).toBe("2026-12-28");
    await press("Previous week");
    expect(calendarDates()[0]).toBe("2026-12-21");
    const table = screen.getByRole("table", { name: "Release calendar" });
    const late = within(table).getByRole("link", { name: "2925" }).closest("li")!;
    expect(late).toHaveTextContent("Date has passed");

    // The button goes once it has done its work, so focus moves to its neighbour.
    await press("Today");
    expect(calendarDates()[0]).toBe("2027-01-04");
    expect(screen.queryByRole("button", { name: "Today" })).toBeNull();
    expect(screen.getByRole("button", { name: "Previous week" })).toHaveFocus();

    await press("Next week");
    expect(calendarDates()[0]).toBe("2027-01-11");
    expect(screen.getByRole("button", { name: "Next week" })).toHaveFocus();
  });

  it("says which days it shows, with years once they aren't all this year's", async () => {
    signedIn();
    open();
    const section = await region("Release calendar");
    const range = section.querySelector("[aria-live]")!;
    expect(range).toHaveTextContent(/4.* – .*24/);
    expect(range).not.toHaveTextContent("2027");
    await press("Previous week");
    expect(range).toHaveTextContent(/2026.* – .*2027/);
  });

  it("comes back to the same weeks after opening a release", async () => {
    signedIn();
    server.use(
      http.get("/api/v1/releases/2925", () => HttpResponse.json({}, { status: 404 })),
    );
    openWithHistory();
    await heading("Release calendar");
    await press("Previous week");
    await press("Previous week");
    await userEvent.click(screen.getByRole("link", { name: "2925" }));
    await goBack();
    await heading("Release calendar");
    expect(calendarDates()[0]).toBe("2026-12-21");
  });

  it("shows a completed release's destinations as done", async () => {
    signedIn(reader, [
      release("2930", {
        status: "completed",
        completed_at: "2027-01-04T20:00:00Z",
        destinations: [dest("EU", "2027-01-04", { status: "completed" })],
      }),
    ]);
    open();
    const table = await screen.findByRole("table", { name: "Release calendar" });
    expect(within(table).getByText("Done")).toHaveClass("status-pill");
  });

  it("keeps the grid when nothing is planned, and leaves undated destinations out", async () => {
    signedIn(reader, [release("2940", { destinations: [dest("AU", null)] })]);
    open();
    const table = await screen.findByRole("table", { name: "Release calendar" });
    expect(within(table).getAllByRole("cell")).toHaveLength(15);
    expect(screen.queryByText("2940")).toBeNull();
    expect(screen.queryByText("No date yet")).toBeNull();
    expect(screen.queryByText("Earlier dates that have passed")).toBeNull();
  });

  it("says nothing is planned where only days in use are listed", async () => {
    screenIs(true);
    signedIn(reader, [release("2940")]);
    open();
    expect(
      await screen.findByText("Nothing is planned in these weeks."),
    ).toBeInTheDocument();
  });

  it("is a list of only the days in use on a narrow screen", async () => {
    screenIs(true);
    signedIn();
    open();
    const section = await region("Release calendar");
    expect(within(section).queryByRole("table")).toBeNull();
    const days = within(section)
      .getByRole("list", { name: "Release calendar" })
      .querySelectorAll(":scope > li");
    expect(days).toHaveLength(5);
    expect(days[1]).toHaveTextContent(/^Today/);
    expect(within(section).getByText("A step failed")).toBeInTheDocument();
  });

  it("shows owners their open releases and what is missing from them", async () => {
    const owner = { id: meFixture.id, display_name: meFixture.display_name };
    signedIn(releaseAdmin, [
      release("2941", { owner, component_count: 0, unmerged_pr_count: 1 }),
      release("2940", {
        owner,
        destinations: [dest("EU", "2027-01-19"), dest("AU", "2027-01-08")],
      }),
      release("2939", { owner, destinations: [dest("AU", "2027-01-04")] }),
      release("2932", { owner, status: "ready" }),
      release("2933"),
      release("2930", { owner, status: "completed" }),
    ]);
    open();
    const section = await region("Your releases");
    const rows = within(section).getAllByRole("listitem");
    expect(rows.map((r) => within(r).getByRole("link").textContent)).toEqual([
      "2939",
      "2940",
      "2941",
      "2932",
    ]);
    expect(rows[0]).toHaveTextContent("Date has passed");
    expect(rows[1]).toHaveTextContent(/Next destination .*8/);
    expect(rows[2]).toHaveTextContent("No components have been added.");
    expect(rows[2]).toHaveTextContent("No destinations have been added.");
    expect(rows[2]).toHaveTextContent("1 PR isn't merged.");
    expect(within(rows[3]).getByText("Ready")).toHaveClass("status-pill");
    expect(rows[3]).toHaveTextContent("No dates yet.");
  });

  it("leaves Your releases out for someone who owns none", async () => {
    signedIn();
    open();
    await heading("Release calendar");
    expect(screen.queryByRole("heading", { name: "Your releases" })).toBeNull();
  });

  it("offers Create release to those who can, opening the form", async () => {
    signedIn(releaseAdmin);
    open();
    await userEvent.click(await screen.findByRole("link", { name: "Create release" }));
    expect(
      await screen.findByRole("form", { name: "Create release" }),
    ).toBeInTheDocument();
  });

  it("doesn't offer Create release to a reader", async () => {
    signedIn();
    open();
    await heading("Release calendar");
    expect(screen.queryByRole("link", { name: "Create release" })).toBeNull();
  });

  it("explains an app with no releases instead of an empty calendar", async () => {
    signedIn(releaseAdmin, []);
    open();
    expect(await screen.findByText("No releases yet.")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Releases by status" })).toBeNull();
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
  });

  it("offers Retry when the releases don't load", async () => {
    signedIn();
    server.use(
      http.get("/api/v1/releases", () => HttpResponse.json({}, { status: 500 }), {
        once: true,
      }),
    );
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await heading("Release calendar");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the page when a refresh fails, and says so", async () => {
    signedIn();
    const { client } = open();
    await heading("Release calendar");
    server.use(
      http.get("/api/v1/releases", () => HttpResponse.json({}, { status: 500 })),
    );
    await act(() => client.refetchQueries({ queryKey: RELEASES_KEY }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Release calendar" })).toBeInTheDocument();
  });

  it("moves Today on when a page left open refreshes after midnight", async () => {
    signedIn();
    const { client } = open();
    const today = async () =>
      within(await screen.findByRole("table", { name: "Release calendar" })).getAllByRole(
        "cell",
      );
    expect((await today())[1]).toHaveTextContent(/^Today/);

    vi.setSystemTime(new Date(2027, 0, 6, 0, 1));
    await act(() => client.refetchQueries({ queryKey: RELEASES_KEY }));
    await waitFor(async () => expect((await today())[2]).toHaveTextContent(/^Today/));
    const cells = await today();
    expect(cells[1]).not.toHaveTextContent("Today");
    // AU failed yesterday and still isn't done; EU is.
    expect(within(cells[1]).getAllByText("Date has passed")).toHaveLength(1);
  });

  it("names the year of a next destination that isn't this year", async () => {
    signedIn(reader, [
      release("2940", {
        owner: { id: meFixture.id, display_name: meFixture.display_name },
        destinations: [dest("EU", "2028-01-05")],
      }),
    ]);
    open();
    expect(await region("Your releases")).toHaveTextContent(/Next destination .*2028/);
  });

  it("goes back Home from a new release, not to a blank form", async () => {
    signedIn(releaseAdmin);
    server.use(
      http.get("/api/v1/releases/owner-candidates", () =>
        HttpResponse.json([{ id: meFixture.id, display_name: "Dev Admin" }]),
      ),
      http.post("/api/v1/releases", () =>
        HttpResponse.json({ version: "2950" }, { status: 201 }),
      ),
      http.get("/api/v1/releases/2950", () => HttpResponse.json({}, { status: 404 })),
    );
    openWithHistory();
    await userEvent.click(await screen.findByRole("link", { name: "Create release" }));
    const form = await screen.findByRole("form", { name: "Create release" });
    await within(form).findByRole("option", { name: /Dev Admin/ });
    await userEvent.type(within(form).getByLabelText("Version"), "2950");
    await userEvent.click(within(form).getByRole("button", { name: "Create release" }));
    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent("/releases/2950"),
    );

    await goBack();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
  });

  it("forgets it was sent to the form once that is cancelled", async () => {
    signedIn(releaseAdmin);
    openWithHistory();
    await userEvent.click(await screen.findByRole("link", { name: "Create release" }));
    const form = await screen.findByRole("form", { name: "Create release" });
    expect(screen.getByTestId("state")).toHaveTextContent("create");
    await userEvent.click(within(form).getByRole("button", { name: "Cancel" }));

    await screen.findByRole("table", { name: "Releases" });
    expect(screen.getByTestId("state")).toHaveTextContent("null");
  });

  it("goes back Home from a count in one step, however many filters were tried", async () => {
    signedIn();
    openWithHistory();
    await userEvent.click(await screen.findByRole("link", { name: "5 open" }));
    const filter = await screen.findByRole("combobox", { name: "Status" });
    await userEvent.selectOptions(filter, "Ready");
    await userEvent.selectOptions(filter, "Planning");

    await goBack();
    expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
  });
});
