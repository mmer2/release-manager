import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { components } from "../../api/schema";
import { renderWithProviders } from "../../test/render";
import { meFixture, server } from "../../test/server";
import { DestinationsPage } from "./DestinationsPage";

type Destination = components["schemas"]["DestinationOut"];

const make = (n: number, name: string, code: string, active = true): Destination => ({
  id:
    `${n}`.repeat(8) +
    "-" +
    `${n}`.repeat(4) +
    "-4" +
    `${n}`.repeat(3) +
    "-8" +
    `${n}`.repeat(3) +
    "-" +
    `${n}`.repeat(12),
  name,
  code,
  is_active: active,
  created_at: "2026-11-01T09:00:00Z",
  row_version: 1,
});
const eu = make(1, "Europe", "EU");
const au = make(2, "Australia", "AU");
const us = make(3, "United States", "US", false);

const apiError = (status: number, code: string, message: string) =>
  HttpResponse.json({ error: { code, message } }, { status });

function listing(items: Destination[]) {
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)),
    http.get("/api/v1/destinations", () => HttpResponse.json(items)),
  );
}

const rowOf = async (name: string) =>
  (await screen.findByRole("rowheader", { name })).closest("tr")!;

describe("DestinationsPage", () => {
  it("adds a destination with an upper-cased code", async () => {
    const items = [eu];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)),
      http.get("/api/v1/destinations", () => HttpResponse.json(items)),
      http.post("/api/v1/destinations", async ({ request }) => {
        const body = (await request.json()) as { name: string; code: string };
        expect(body.name).toBe("Asia Pacific");
        const created = {
          ...eu,
          ...body,
          code: body.code.toUpperCase(),
          id: "44444444-4444-4444-8444-444444444444",
        };
        items.push(created);
        return HttpResponse.json(created, { status: 201 });
      }),
    );
    renderWithProviders(<DestinationsPage />);
    await screen.findByText("Europe");

    await userEvent.click(screen.getByRole("button", { name: "Add destination" }));
    await userEvent.type(screen.getByLabelText("Name"), "Asia Pacific");
    await userEvent.type(screen.getByLabelText("Code"), "apac");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    const row = await rowOf("Asia Pacific");
    expect(row).toHaveTextContent("APAC");
    expect(screen.getByRole("status")).toHaveTextContent("Asia Pacific was added.");
  });

  it("lists destinations without any ordering controls", async () => {
    listing([au, eu, us]);
    renderWithProviders(<DestinationsPage />);
    const row = await rowOf("Europe");
    // The destination name is the row header, so a screen reader announces "Europe", not a number.
    expect(row).toHaveTextContent("EU");
    expect(screen.queryByRole("button", { name: /^Move / })).toBeNull();
    expect(screen.queryByRole("button", { name: /^(Up|Down)$/ })).toBeNull();
    expect(screen.queryByText(/run order|order they usually run/i)).toBeNull();
    const names = screen.getAllByRole("rowheader").map((h) => h.textContent);
    expect(names).toEqual(["Australia", "Europe", "United States"]);
  });

  it("shows the code-taken message on 409", async () => {
    listing([eu]);
    server.use(
      http.post("/api/v1/destinations", () =>
        apiError(
          409,
          "destination_code_taken",
          "That code is already used by another destination.",
        ),
      ),
    );
    renderWithProviders(<DestinationsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Add destination" }));
    await userEvent.type(screen.getByLabelText("Name"), "Elsewhere");
    await userEvent.type(screen.getByLabelText("Code"), "eu");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("That code is already used by another destination."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Code")).toHaveAttribute("aria-invalid", "true");
  });

  it("archives a destination, keeping the row listed", async () => {
    let current = { ...eu };
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)),
      http.get("/api/v1/destinations", () => HttpResponse.json([current])),
      http.patch(`/api/v1/destinations/${eu.id}`, async ({ request }) => {
        const body = await request.json();
        expect(body).toEqual({ row_version: 1, is_active: false });
        current = { ...current, is_active: false, row_version: 2 };
        return HttpResponse.json(current);
      }),
    );
    renderWithProviders(<DestinationsPage />);
    const row = await rowOf("Europe");
    expect(within(row).getByText("Active", { selector: ".status-pill" })).toHaveAttribute(
      "data-tone",
      "success",
    );
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    await userEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(await screen.findByText("Europe was archived.")).toBeInTheDocument();
    await waitFor(async () =>
      expect(within(await rowOf("Europe")).getByText("Archived")).toBeVisible(),
    );
    expect(
      within(await rowOf("Europe")).getByText("Archived", { selector: ".status-pill" }),
    ).toHaveAttribute("data-tone", "quiet");
  });

  it("archive sits in its own action group", async () => {
    listing([make(1, "Europe", "EU")]);
    renderWithProviders(<DestinationsPage />);
    await userEvent.click(
      within(await rowOf("Europe")).getByRole("button", { name: "Edit" }),
    );
    const group = screen.getByRole("group", { name: "Actions for Europe" });
    const archive = within(group).getByRole("button", { name: "Archive" });
    expect(screen.getByRole("form", { name: "Edit Europe" })).not.toContainElement(
      archive,
    );
    expect(archive).toHaveClass("btn-quiet", "btn-small");
  });

  it("archive is disabled while there are unsaved edits", async () => {
    listing([make(1, "Europe", "EU")]);
    let patched = false;
    server.use(
      http.patch(/\/api\/v1\/destinations\/.+/, () => {
        patched = true;
        return HttpResponse.json({});
      }),
    );
    renderWithProviders(<DestinationsPage />);
    await userEvent.click(
      within(await rowOf("Europe")).getByRole("button", { name: "Edit" }),
    );
    const archive = screen.getByRole("button", { name: "Archive" });
    expect(archive).toHaveAttribute("aria-disabled", "false");
    await userEvent.type(screen.getByLabelText("Name"), " West");
    expect(archive).toHaveAttribute("aria-disabled", "true");
    expect(archive).toHaveAccessibleDescription("Save or cancel your changes first.");
    await userEvent.click(archive);
    expect(patched).toBe(false);
  });

  it("code hint shows the substitution with the current code", async () => {
    listing([make(1, "Europe", "EU")]);
    renderWithProviders(<DestinationsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Add destination" }));
    const code = screen.getByLabelText("Code");
    expect(code).toHaveAccessibleDescription(
      "Runbook steps use it as {{destination.code}}: db_deploy-LIVE_{{destination.code}} becomes db_deploy-LIVE_EU.",
    );
    await userEvent.type(code, "au");
    expect(code).toHaveAccessibleDescription(
      "Runbook steps use it as {{destination.code}}: db_deploy-LIVE_{{destination.code}} becomes db_deploy-LIVE_AU.",
    );
  });

  it("shows the empty state", async () => {
    listing([]);
    renderWithProviders(<DestinationsPage />);
    expect(await screen.findByText("No destinations yet.")).toBeInTheDocument();
    expect(
      screen.getByText("Add the regions or environments releases go to."),
    ).toBeInTheDocument();
  });
});
