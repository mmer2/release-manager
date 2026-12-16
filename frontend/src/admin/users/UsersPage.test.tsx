import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import type { components } from "../../api/schema";
import { renderWithProviders } from "../../test/render";
import { meFixture, server } from "../../test/server";
import { UsersPage } from "./UsersPage";

type User = components["schemas"]["UserOut"];

const base: User = {
  id: "11111111-1111-4111-8111-111111111111",
  username: "tom.reid",
  display_name: "Tom Reid",
  email: "tom.reid@example.com",
  role: "reader",
  is_active: true,
  must_change_password: false,
  locked_until: null,
  created_at: "2026-11-01T09:00:00Z",
  row_version: 3,
};
const admin: User = {
  ...base,
  id: meFixture.id,
  username: "admin",
  display_name: "Dev Admin",
  email: "admin@example.com",
  role: "admin",
};
const gone: User = {
  ...base,
  id: "22222222-2222-4222-8222-222222222222",
  username: "old.hand",
  display_name: "Old Hand",
  email: null,
  is_active: false,
};

function signedIn(users: User[]) {
  server.use(
    http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)),
    http.get("/api/v1/users", () => HttpResponse.json(users)),
  );
}

const apiError = (status: number, code: string, message: string) =>
  HttpResponse.json({ error: { code, message } }, { status });

// The "Create user" name is on both the opener and the submit button; the submit sits in the form.
const submitCreate = () =>
  userEvent.click(
    within(screen.getByRole("form", { name: "Create user" })).getByRole("button", {
      name: "Create user",
    }),
  );

describe("UsersPage", () => {
  it("creates a user and shows it in the table", async () => {
    const users = [admin];
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)),
      http.get("/api/v1/users", () => HttpResponse.json(users)),
      http.post("/api/v1/users", async ({ request }) => {
        const body = (await request.json()) as Record<string, string>;
        expect(body).toMatchObject({
          username: "sam.okafor",
          display_name: "Sam Okafor",
          email: "sam.okafor@example.com",
          role: "contributor",
          temporary_password: "a long temp pass 1",
        });
        const created = { ...base, ...body, id: "33333333-3333-4333-8333-333333333333" };
        users.push(created as User);
        return HttpResponse.json(created, { status: 201 });
      }),
    );
    renderWithProviders(<UsersPage />);
    await screen.findByText("Dev Admin");

    await userEvent.click(screen.getByRole("button", { name: "Create user" }));
    await userEvent.type(screen.getByLabelText("Username"), "sam.okafor");
    await userEvent.type(screen.getByLabelText("Display name"), "Sam Okafor");
    await userEvent.type(screen.getByLabelText("Email"), "sam.okafor@example.com");
    await userEvent.selectOptions(screen.getByLabelText("Role"), "contributor");
    await userEvent.type(
      screen.getByLabelText("Temporary password"),
      "a long temp pass 1",
    );
    await submitCreate();

    const cell = await screen.findByRole("cell", { name: "Sam Okafor" });
    expect(cell.closest("tr")).toHaveTextContent("Contributor");
  });

  // The form lays out as two rows (identity, then access) by source order in a three-column grid.
  it("orders the create fields identity first, then role and password", async () => {
    signedIn([admin]);
    renderWithProviders(<UsersPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Create user" }));
    const form = screen.getByRole("form", { name: "Create user" });
    const labels = [...form.querySelectorAll("label")].map((l) => l.textContent);
    expect(labels).toEqual([
      "Username",
      "Display name",
      "Email",
      "Role",
      "Temporary password",
    ]);
  });

  it("shows the field message when the username is taken", async () => {
    signedIn([admin]);
    server.use(
      http.post("/api/v1/users", () =>
        apiError(409, "username_taken", "That username is already taken."),
      ),
    );
    renderWithProviders(<UsersPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Create user" }));
    await userEvent.type(screen.getByLabelText("Username"), "admin");
    await userEvent.type(screen.getByLabelText("Display name"), "Another");
    await userEvent.type(
      screen.getByLabelText("Temporary password"),
      "a long temp pass 1",
    );
    await submitCreate();
    expect(
      await screen.findByText("That username is already taken."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Username")).toHaveAttribute("aria-invalid", "true");
  });

  async function editTom() {
    renderWithProviders(<UsersPage />);
    const row = (await screen.findByRole("cell", { name: "Tom Reid" })).closest("tr")!;
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    expect(screen.queryByRole("checkbox", { name: "Active" })).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText("Role"), "contributor");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  }

  it("shows stale-row message on 409 stale_row_version", async () => {
    signedIn([admin, base]);
    server.use(
      http.patch(`/api/v1/users/${base.id}`, async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        expect(body).toMatchObject({ row_version: 3, role: "contributor" });
        expect(body).not.toHaveProperty("is_active");
        return apiError(
          409,
          "stale_row_version",
          "This user was changed by someone else. Reload and try again.",
        );
      }),
    );
    await editTom();
    expect(
      await screen.findByText(
        "This user was changed by someone else. Reload and try again.",
      ),
    ).toBeInTheDocument();
  });

  it("shows last-admin message on 409 last_admin", async () => {
    signedIn([admin, base]);
    server.use(
      http.patch(`/api/v1/users/${base.id}`, () =>
        apiError(409, "last_admin", "At least one active Administrator is required."),
      ),
    );
    await editTom();
    expect(
      await screen.findByText("At least one active Administrator is required."),
    ).toBeInTheDocument();
  });

  it("status is shown as text, not colour only", async () => {
    signedIn([
      admin,
      gone,
      { ...base, locked_until: new Date(Date.now() + 10 * 60_000).toISOString() },
      {
        ...base,
        id: "22222222-2222-4222-8222-222222222222",
        username: "new.starter",
        display_name: "New Starter",
        email: "new.starter@example.com",
        must_change_password: true,
      },
    ]);
    renderWithProviders(<UsersPage />);
    const goneRow = (await screen.findByRole("cell", { name: "Old Hand" })).closest(
      "tr",
    )!;
    expect(within(goneRow).getByText("Deactivated")).toBeInTheDocument();
    // The row's only resting control is Edit; account actions live in the expanded panel.
    expect(within(goneRow).queryByRole("button", { name: "Reactivate" })).toBeNull();
    await userEvent.click(within(goneRow).getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("button", { name: "Reactivate" })).toBeInTheDocument();
    const lockedRow = screen.getByRole("cell", { name: "Tom Reid" }).closest("tr")!;
    expect(within(lockedRow).getByText(/^Locked until /)).toBeInTheDocument();
    const adminRow = screen.getByRole("cell", { name: /Dev Admin/ }).closest("tr")!;
    expect(within(adminRow).getByText("Active")).toBeInTheDocument();

    const pill = (row: HTMLElement, word: string | RegExp) =>
      within(row).getByText(word, { selector: ".status-pill" });
    expect(pill(goneRow, "Deactivated")).toHaveAttribute("data-tone", "quiet");
    expect(pill(lockedRow, /^Locked until /)).toHaveAttribute("data-tone", "warning");
    expect(pill(adminRow, "Active")).toHaveAttribute("data-tone", "success");
    const newRow = screen.getByRole("cell", { name: "New Starter" }).closest("tr")!;
    const note = within(newRow).getByText("Temporary password");
    expect(pill(newRow, "Active")).not.toContainElement(note);
  });

  it("offers Reset password for others but not for your own row", async () => {
    signedIn([admin, base]);
    server.use(
      http.post(`/api/v1/users/${base.id}/reset-password`, async ({ request }) => {
        expect(await request.json()).toEqual({
          temporary_password: "another long temp 2",
        });
        return HttpResponse.json({ ...base, must_change_password: true });
      }),
    );
    renderWithProviders(<UsersPage />);
    const own = (await screen.findByRole("cell", { name: /Dev Admin/ })).closest("tr")!;
    expect(within(own).queryByRole("button", { name: "Reset password" })).toBeNull();
    expect(within(own).queryByRole("button", { name: "Deactivate" })).toBeNull();
    await userEvent.click(within(own).getByRole("button", { name: "Edit" }));
    expect(screen.queryByRole("button", { name: "Reset password" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Deactivate" })).toBeNull();
    await userEvent.click(within(own).getByRole("button", { name: "Edit" }));
    const row = screen.getByRole("cell", { name: "Tom Reid" }).closest("tr")!;
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("button", { name: "Reset password" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await userEvent.click(screen.getByRole("button", { name: "Reset password" }));
    await userEvent.type(
      screen.getByLabelText("Temporary password"),
      "another long temp 2",
    );
    await userEvent.click(
      within(screen.getByRole("form", { name: "Reset password for Tom Reid" })).getByRole(
        "button",
        { name: "Reset password" },
      ),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Password reset for Tom Reid",
    );
  });

  it("recovers from a stale Deactivate: refetches and offers Reload users", async () => {
    let version = 3;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)),
      http.get("/api/v1/users", () =>
        HttpResponse.json([admin, { ...base, row_version: version }]),
      ),
      http.patch(`/api/v1/users/${base.id}`, async ({ request }) => {
        const body = (await request.json()) as { row_version: number };
        if (body.row_version !== 4) {
          version = 4;
          return apiError(
            409,
            "stale_row_version",
            "This user was changed by someone else. Reload and try again.",
          );
        }
        return HttpResponse.json({ ...base, is_active: false, row_version: 5 });
      }),
    );
    renderWithProviders(<UsersPage />);
    const row = (await screen.findByRole("cell", { name: "Tom Reid" })).closest("tr")!;
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    await userEvent.click(screen.getByRole("button", { name: "Deactivate" }));
    expect(
      await screen.findByText(
        "This user was changed by someone else. Reload and try again.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reload users" })).toBeInTheDocument();
    // The refetch delivered row_version 4, so the second attempt succeeds.
    await userEvent.click(await screen.findByRole("button", { name: "Deactivate" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Tom Reid was deactivated.",
    );
  });

  it("keeps the live region in the DOM while empty", async () => {
    signedIn([admin]);
    renderWithProviders(<UsersPage />);
    await screen.findByText("Dev Admin");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });
});

describe("UsersPage search", () => {
  const ana: User = {
    ...base,
    id: "44444444-4444-4444-8444-444444444444",
    username: "ana.costa",
    display_name: "Ana Costa-Silva",
    email: "ana.costa@example.com",
    role: "contributor",
  };
  const rows = () => screen.getAllByRole("row").slice(1); // drop the header row

  it("filters by username or display name, case-insensitively, and counts matches", async () => {
    signedIn([admin, ana, base, gone]);
    renderWithProviders(<UsersPage />);
    await screen.findByText("Dev Admin");
    const search = screen.getByRole("searchbox", { name: "Search users" });

    await userEvent.type(search, "ANA");
    expect(rows()).toHaveLength(1);
    expect(screen.getByText("Ana Costa-Silva")).toBeInTheDocument();
    expect(screen.getByText("Showing 1 of 4 users")).toBeInTheDocument();

    await userEvent.clear(search);
    await userEvent.type(search, "reid");
    expect(screen.getByText("Tom Reid")).toBeInTheDocument();
    expect(screen.queryByText("Ana Costa-Silva")).not.toBeInTheDocument();
  });

  it("keeps deactivated users searchable", async () => {
    signedIn([admin, gone]);
    renderWithProviders(<UsersPage />);
    await screen.findByText("Dev Admin");
    await userEvent.type(screen.getByRole("searchbox", { name: "Search users" }), "old");
    expect(screen.getByText("Old Hand")).toBeInTheDocument();
    expect(screen.getByText("Deactivated")).toBeInTheDocument();
  });

  it("shows an empty state with a way back when nothing matches", async () => {
    signedIn([admin, ana]);
    renderWithProviders(<UsersPage />);
    await screen.findByText("Dev Admin");
    const search = screen.getByRole("searchbox", { name: "Search users" });

    await userEvent.type(search, "xyz");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByText("No users match “xyz”")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(screen.getByText("Ana Costa-Silva")).toBeInTheDocument();
    expect(screen.queryByText(/^Showing/)).not.toBeInTheDocument();
  });

  it("clears the search with Escape", async () => {
    signedIn([admin, ana]);
    renderWithProviders(<UsersPage />);
    await screen.findByText("Dev Admin");
    const search = screen.getByRole("searchbox", { name: "Search users" });
    await userEvent.type(search, "ana{Escape}");
    expect(search).toHaveValue("");
    expect(rows()).toHaveLength(2);
  });
});

describe("UsersPage email", () => {
  it("lists each user's email and says when there is none", async () => {
    signedIn([admin, base, gone]);
    renderWithProviders(<UsersPage />);
    expect(
      await screen.findByRole("columnheader", { name: "Email" }),
    ).toBeInTheDocument();
    const tom = (await screen.findByRole("cell", { name: "Tom Reid" })).closest("tr")!;
    expect(within(tom).getByText("tom.reid@example.com")).toBeInTheDocument();
    const old = screen.getByRole("cell", { name: "Old Hand" }).closest("tr")!;
    expect(within(old).getByText("No email")).toBeInTheDocument();
  });

  it("finds users by email", async () => {
    signedIn([admin, base, gone]);
    renderWithProviders(<UsersPage />);
    await screen.findByText("Tom Reid");
    await userEvent.type(screen.getByRole("searchbox"), "TOM.REID@");
    expect(screen.getByText("Tom Reid")).toBeInTheDocument();
    expect(screen.queryByText("Dev Admin")).toBeNull();
  });

  it("shows email_taken on the Email field when creating", async () => {
    signedIn([admin]);
    server.use(
      http.post("/api/v1/users", () =>
        apiError(
          409,
          "email_taken",
          "That email address is already used by another user.",
        ),
      ),
    );
    renderWithProviders(<UsersPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Create user" }));
    await userEvent.type(screen.getByLabelText("Username"), "sam");
    await userEvent.type(screen.getByLabelText("Display name"), "Sam");
    await userEvent.type(screen.getByLabelText("Email"), "admin@example.com");
    await userEvent.type(
      screen.getByLabelText("Temporary password"),
      "a long temp pass 1",
    );
    await submitCreate();
    expect(
      await screen.findByText("That email address is already used by another user."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Email")).toHaveAttribute("aria-invalid", "true");
  });

  it("requires an email before saving a user who has none", async () => {
    const noEmail: User = { ...base, email: null };
    signedIn([admin, noEmail]);
    let patches = 0;
    server.use(
      http.patch(`/api/v1/users/${base.id}`, async ({ request }) => {
        patches += 1;
        const body = (await request.json()) as Record<string, unknown>;
        expect(body).toEqual({ row_version: 3, email: "tom@example.com" });
        return HttpResponse.json({
          ...noEmail,
          email: "tom@example.com",
          row_version: 4,
        });
      }),
    );
    renderWithProviders(<UsersPage />);
    const row = (await screen.findByRole("cell", { name: "Tom Reid" })).closest("tr")!;
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    const email = screen.getByLabelText("Email");
    expect(email).toHaveValue("");

    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(patches).toBe(0);
    expect(email).toHaveAttribute("aria-invalid", "true");
    expect(
      screen.getByText("Enter an email address like name@example.com."),
    ).toBeInTheDocument();
    expect(email).toHaveFocus();

    await userEvent.type(email, "  Tom@Example.com ");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(patches).toBe(1));
    await waitFor(() =>
      expect(screen.queryByRole("form", { name: "Edit Tom Reid" })).toBeNull(),
    );
  });
});
