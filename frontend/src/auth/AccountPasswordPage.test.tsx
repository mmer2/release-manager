import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { App } from "../app/App";
import { renderWithProviders } from "../test/render";
import { meFixture, server } from "../test/server";

const SUCCESS = "Password changed. You've been signed out everywhere else.";

async function change(current: string, next: string) {
  await userEvent.type(await screen.findByLabelText("Current password"), current);
  await userEvent.type(screen.getByLabelText("New password"), next);
  await userEvent.type(screen.getByLabelText("Confirm new password"), next);
  await userEvent.click(screen.getByRole("button", { name: "Change password" }));
}

describe("AccountPasswordPage", () => {
  it("confirms the change in place", async () => {
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)),
      http.post("/api/v1/auth/change-password", () =>
        HttpResponse.json({ ...meFixture, csrf_token: "csrf-2" }),
      ),
    );
    renderWithProviders(<App />, "/account/password");
    await change("old password 1", "a long new password");

    expect(await screen.findByRole("status")).toHaveTextContent(SUCCESS);
    expect(screen.getByTestId("location")).toHaveTextContent("/account/password");
    for (const label of ["Current password", "New password", "Confirm new password"]) {
      expect(screen.getByLabelText(label)).toHaveValue("");
    }
  });

  it("changes it twice in a row with the fresh token", async () => {
    const tokens: (string | null)[] = [];
    let issued = 1;
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)),
      http.post("/api/v1/auth/change-password", ({ request }) => {
        tokens.push(request.headers.get("x-csrf-token"));
        issued += 1;
        return HttpResponse.json({ ...meFixture, csrf_token: `csrf-${issued}` });
      }),
    );
    renderWithProviders(<App />, "/account/password");
    await change("old password 1", "a long new password");
    await screen.findByRole("status");
    await change("a long new password", "another long password");
    await waitFor(() => expect(tokens).toHaveLength(2));
    expect(tokens).toEqual(["csrf-1", "csrf-2"]);
  });

  it("announces the second change too", async () => {
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)),
      http.post("/api/v1/auth/change-password", () =>
        HttpResponse.json({ ...meFixture, csrf_token: "csrf-2" }),
      ),
    );
    renderWithProviders(<App />, "/account/password");
    // Wait for the page: until /me resolves, the only status on screen is the app's "Loading".
    await screen.findByLabelText("Current password");
    const status = screen.getByRole("status", { hidden: true });
    await change("old password 1", "a long new password");
    await waitFor(() => expect(status).toHaveTextContent(SUCCESS));
    const first = status.firstElementChild;
    expect(first).not.toBeNull();

    await change("a long new password", "another long password");
    // Same words, but a new node: a live region only speaks when its content changes.
    await waitFor(() => expect(status.firstElementChild).not.toBe(first));
    expect(status).toHaveTextContent(SUCCESS);
  });
});
