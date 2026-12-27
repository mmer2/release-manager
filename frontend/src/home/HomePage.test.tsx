import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../app/App";
import {
  RELEASE_ACTIVITY_KEY,
  RELEASES_KEY,
  type ReleaseActivity,
  type ReleaseSummary,
} from "../releases/api";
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

/** Something that happened, at a time on the reader's own clock. */
const happened = (
  version: string,
  action: ReleaseActivity["action"],
  at: Date,
  actor: ReleaseActivity["actor"] = priya,
): ReleaseActivity => ({
  id: at.getTime(),
  occurred_at: at.toISOString(),
  version,
  action,
  actor,
});

function signedIn(
  me: object = reader,
  list: ReleaseSummary[] = releases,
  activity: ReleaseActivity[] = [],
) {
  server.use(
    http.get("/api/v1/release-activity", () => HttpResponse.json(activity)),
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

  it("shows each running release and its status, leading to its runbook", async () => {
    signedIn();
    open();
    const section = await region("In progress");
    expect(within(section).getByRole("link", { name: "Release 2931" })).toHaveAttribute(
      "href",
      "/releases/2931?tab=runbook",
    );
    // Its destinations are on the calendar and the release, not here.
    const rows = within(section).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual(["Release 2931In progress"]);
    expect(within(rows[0]).getByText("In progress")).toHaveClass("status-pill");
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
    expect(cells[1]).toHaveTextContent(/^Today/);
    expect(within(cells[1]).getAllByRole("listitem")).toHaveLength(2);
    expect(within(cells[1]).getByText("A step failed")).toHaveClass("status-pill");
    // A past day speaks for itself.
    expect(within(table).queryByText("Date has passed")).toBeNull();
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
    expect(within(table).getByRole("link", { name: "2925" })).toBeInTheDocument();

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

  it.each([
    ["the grid", false],
    ["the narrow list", true],
  ])("keeps a cancelled release on its day in %s, faded and named", async (_, narrow) => {
    screenIs(narrow);
    signedIn(reader, [
      release("2919", { status: "cancelled", destinations: [dest("EU", "2027-01-07")] }),
      release("2932", { status: "ready", destinations: [dest("US", "2027-01-07")] }),
    ]);
    open();
    const section = await region("Release calendar");
    const entry = (version: string) =>
      within(section).getByRole("link", { name: version }).closest("li");
    expect(within(entry("2919")!).getByText("Cancelled")).toHaveClass("status-pill");
    expect(entry("2919")).toHaveClass("calendar-entry-inactive");
    expect(entry("2932")).not.toHaveClass("calendar-entry-inactive");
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

  it("lists what happened to releases lately, by day, newest first", async () => {
    signedIn(reader, releases, [
      happened("2940", "release.marked_ready", new Date(2027, 0, 5, 10, 12)),
      happened("2939", "release.created", new Date(2027, 0, 5, 0, 1)),
      happened("2920", "release.completed", new Date(2027, 0, 4, 23, 59)),
      happened("2931", "release.started", new Date(2027, 0, 4, 18, 2)),
      happened("2919", "release.cancelled", new Date(2027, 0, 3, 11, 30)),
      happened("2932", "release.returned_to_planning", new Date(2027, 0, 3, 9, 0)),
      happened("2800", "release.reopened", new Date(2026, 11, 31, 16, 20), null),
    ]);
    open();
    const section = await region("Recent activity");
    const days = within(section).getAllByRole("heading", { level: 3 });
    expect(days.slice(0, 2).map((d) => d.textContent)).toEqual(["Today", "Yesterday"]);
    expect(days).toHaveLength(4);
    expect(days[2]).toHaveTextContent(/3/);
    expect(days[2]).not.toHaveTextContent("2027");
    expect(days[3]).toHaveTextContent(/31.*2026|2026.*31/);

    const today = within(section).getByRole("list", { name: "Today" });
    expect(
      within(today)
        .getAllByRole("listitem")
        .map((r) => r.textContent),
    ).toEqual([
      "10:122940 Marked ready by Priya Shah",
      "00:012939 Created by Priya Shah",
    ]);
    expect(within(today).getByRole("link", { name: "2940" })).toHaveAttribute(
      "href",
      "/releases/2940",
    );
    for (const text of [
      "Completed by Priya Shah",
      "Started by Priya Shah",
      "Cancelled by Priya Shah",
      "Moved back to planning by Priya Shah",
    ]) {
      expect(section).toHaveTextContent(text);
    }
    // Nobody is named when the event has no one.
    expect(within(section).getAllByRole("listitem").at(-1)).toHaveTextContent(
      /2800 Reopened$/,
    );
  });

  it("leaves Recent activity out while there is none, and Your releases for good", async () => {
    const owner = { id: meFixture.id, display_name: meFixture.display_name };
    signedIn(releaseAdmin, [release("2940", { owner })]);
    open();
    await heading("Release calendar");
    await waitFor(() =>
      expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(1),
    );
  });

  it("keeps the rest of Home when recent activity doesn't load, and offers Retry", async () => {
    const event = happened("2940", "release.created", new Date(2027, 0, 5, 9));
    signedIn(reader, releases, [event]);
    server.use(
      http.get("/api/v1/release-activity", () => HttpResponse.json({}, { status: 500 }), {
        once: true,
      }),
    );
    open();
    const section = await region("Recent activity");
    expect(await within(section).findByRole("alert")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Release calendar" })).toBeInTheDocument();
    await userEvent.click(within(section).getByRole("button", { name: "Retry" }));
    expect(await within(section).findByText(/Created by/)).toBeInTheDocument();
    expect(within(section).queryByRole("alert")).toBeNull();
    // The Retry button has gone, so the section takes the focus it held.
    expect(section).toHaveFocus();
  });

  it("doesn't keep an idle session alive by refreshing recent activity", async () => {
    const marks: (string | null)[] = [];
    signedIn();
    server.use(
      http.get("/api/v1/release-activity", ({ request }) => {
        marks.push(request.headers.get("X-Background-Refresh"));
        return HttpResponse.json([]);
      }),
    );
    const { client } = open();
    await heading("Release calendar");
    await waitFor(() => expect(client.getQueryData(RELEASE_ACTIVITY_KEY)).toBeDefined());
    await act(() => client.refetchQueries({ queryKey: RELEASE_ACTIVITY_KEY }));
    // Opening Home is the person's own request; the refresh after it isn't.
    expect(marks).toEqual([null, "1"]);
  });

  it("keeps recent activity up to date on a page left open", async () => {
    signedIn(reader, releases, [
      happened("2940", "release.created", new Date(2027, 0, 5, 9)),
    ]);
    const { client } = open();
    expect(await screen.findByText(/Created by/)).toBeInTheDocument();
    signedIn(reader, releases, [
      happened("2940", "release.marked_ready", new Date(2027, 0, 5, 23, 50)),
    ]);
    vi.setSystemTime(new Date(2027, 0, 6, 0, 1));
    await act(() => client.refetchQueries({ queryKey: RELEASE_ACTIVITY_KEY }));
    expect(await screen.findByText(/Marked ready by/)).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Yesterday" })).toBeInTheDocument();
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
