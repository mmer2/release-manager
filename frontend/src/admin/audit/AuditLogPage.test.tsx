import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "../../test/render";
import { meFixture, server } from "../../test/server";
import { AuditLogPage } from "./AuditLogPage";
import { describeEvent } from "./describe";

const actor = { id: meFixture.id, username: "admin", display_name: "Priya Shah" };
const TOM = "11111111-1111-4111-8111-111111111111";

const roleChange = {
  id: 12,
  occurred_at: "2026-11-28T03:32:07Z",
  actor,
  action: "user.updated",
  entity_type: "user",
  entity_id: TOM,
  release_id: null,
  changes: { role: { from: "reader", to: "contributor" } },
};
const unknown = {
  id: 11,
  occurred_at: "2026-11-28T03:00:00Z",
  actor: null,
  action: "release.renamed",
  entity_type: "release",
  entity_id: "r-9",
  release_id: null,
  changes: { name: { from: "AU 7", to: "AU 8" } },
};
const older = {
  ...unknown,
  id: 10,
  action: "auth.login_succeeded",
  entity_type: "user",
  entity_id: meFixture.id,
  actor,
  changes: null,
};

function signedIn() {
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)),
    http.get("/api/v1/users", () =>
      HttpResponse.json([
        {
          id: TOM,
          username: "tom.reid",
          display_name: "Tom Reid",
          role: "contributor",
          is_active: true,
          must_change_password: false,
          locked_until: null,
          created_at: "2026-11-01T09:00:00Z",
          row_version: 1,
        },
      ]),
    ),
  );
}

describe("AuditLogPage", () => {
  it("audit page renders from→to changes and loads more", async () => {
    signedIn();
    const seen: (string | null)[] = [];
    server.use(
      http.get("/api/v1/audit-events", ({ request }) => {
        const cursor = new URL(request.url).searchParams.get("cursor");
        seen.push(cursor);
        return cursor
          ? HttpResponse.json({ items: [older], next_cursor: null })
          : HttpResponse.json({ items: [roleChange, unknown], next_cursor: "11" });
      }),
    );
    renderWithProviders(<AuditLogPage />);

    const sentence = await screen.findByText(
      "Tom Reid's role changed: Reader → Contributor",
    );
    const row = sentence.closest("tr")!;
    expect(within(row).getByRole("rowheader")).toHaveTextContent("12");
    expect(within(row).getByText("user.updated")).toBeInTheDocument();
    expect(within(row).getByText(/by Priya Shah/)).toBeInTheDocument();

    // Unknown action: generic sentence plus the raw from → to per field.
    const other = screen.getByText("release.renamed on release r-9").closest("tr")!;
    expect(within(other).getByText("name")).toBeInTheDocument();
    expect(within(other).getByText("AU 7 → AU 8")).toBeInTheDocument();
    expect(within(other).getByText(/system/)).toBeInTheDocument();

    for (const name of ["Time", "User", "Action", "Entity", "Changes"]) {
      expect(screen.getByRole("columnheader", { name })).toBeInTheDocument();
    }

    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Priya Shah signed in")).toBeInTheDocument();
    expect(seen).toEqual([null, "11"]);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("shows the time with a short timezone name", async () => {
    signedIn();
    server.use(
      http.get("/api/v1/audit-events", () =>
        HttpResponse.json({ items: [roleChange], next_cursor: null }),
      ),
    );
    renderWithProviders(<AuditLogPage />);
    const row = (await screen.findByText(/Tom Reid's role changed/)).closest("tr")!;
    const zone =
      new Intl.DateTimeFormat(undefined, { timeZoneName: "short" })
        .formatToParts(new Date(roleChange.occurred_at))
        .find((p) => p.type === "timeZoneName")?.value ?? "";
    expect(zone).not.toBe("");
    expect(within(row).getByText(new RegExp(zone))).toBeInTheDocument();
  });

  it("sends the action prefix filter", async () => {
    signedIn();
    const actions: (string | null)[] = [];
    server.use(
      http.get("/api/v1/audit-events", ({ request }) => {
        actions.push(new URL(request.url).searchParams.get("action"));
        return HttpResponse.json({ items: [], next_cursor: null });
      }),
    );
    renderWithProviders(<AuditLogPage />);
    await userEvent.selectOptions(await screen.findByLabelText("Action"), "auth.");
    expect(await screen.findByText("No events match these filters.")).toBeInTheDocument();
    expect(actions).toEqual([null, "auth."]);
  });
});

describe("describeEvent", () => {
  const names = new Map([[TOM, "Tom Reid"]]);

  it("falls back to action, entity type and id", () => {
    expect(describeEvent(unknown, names).sentence).toBe("release.renamed on release r-9");
  });

  it("describes known actions", () => {
    expect(
      describeEvent(
        { ...roleChange, action: "user.password_reset", changes: null },
        names,
      ).sentence,
    ).toBe("Password reset for Tom Reid");
    expect(
      describeEvent(
        {
          ...roleChange,
          action: "user.created",
          changes: { username: "sam", display_name: "Sam Okafor", role: "release_admin" },
        },
        names,
      ).sentence,
    ).toBe("New user Sam Okafor · Release Admin");
    expect(
      describeEvent(
        { ...roleChange, changes: { is_active: { from: true, to: false } } },
        names,
      ).sentence,
    ).toBe("Tom Reid was deactivated");
  });
});
