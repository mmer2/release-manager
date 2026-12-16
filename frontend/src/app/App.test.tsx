import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "../test/render";
import { meFixture, server } from "../test/server";
import { App } from "./App";

const releaseAdmin = {
  ...meFixture,
  role: "release_admin",
  permissions: ["manage_releases", "update_steps", "view"],
};
const contributor = {
  ...meFixture,
  role: "contributor",
  permissions: ["update_steps", "view"],
};
const reader = { ...meFixture, role: "reader", permissions: ["view"] };
const fullAdmin = {
  ...meFixture,
  permissions: [
    ...meFixture.permissions,
    "manage_template",
    "manage_releases",
    "manage_system",
  ],
};

describe("App", () => {
  it("renders a not-found page inside the shell for unknown routes", async () => {
    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)));
    renderWithProviders(<App />, "/nope");
    expect(
      await screen.findByRole("heading", { name: "Page not found" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go back to Home" })).toHaveAttribute(
      "href",
      "/",
    );
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
  });

  it("keeps the audit log away from everyone but Administrators", async () => {
    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(releaseAdmin)));
    renderWithProviders(<App />, "/admin/audit");
    expect(
      await screen.findByText("You don't have access to this page."),
    ).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).queryByRole("link", { name: "Audit log" })).toBeNull();
  });

  it("puts the admin pages in an Admin menu, in order", async () => {
    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(fullAdmin)));
    renderWithProviders(<App />, "/nope");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    // The bar itself holds only Home and Releases next to the menu.
    expect(
      within(nav)
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual(["Home", "Releases"]);
    const trigger = within(nav).getByRole("button", { name: "Admin" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const menu = document.getElementById(trigger.getAttribute("aria-controls")!)!;
    expect(menu).toBeVisible();
    expect(
      within(menu)
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual([
      "Components",
      "Destinations",
      "Runbook template",
      "Users",
      "Audit log",
      "System settings",
    ]);
  });

  it("shows only the admin pages the user may open", async () => {
    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)));
    renderWithProviders(<App />, "/nope");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    await userEvent.click(within(nav).getByRole("button", { name: "Admin" }));
    expect(within(nav).queryByRole("link", { name: "Runbook template" })).toBeNull();
    expect(within(nav).getByRole("link", { name: "Audit log" })).toBeInTheDocument();
  });

  it.each([
    ["Release Admin", releaseAdmin],
    ["Contributor", contributor],
    ["Reader", reader],
  ])("hides the Admin menu from a %s", async (_role, me) => {
    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(me)));
    renderWithProviders(<App />, "/nope");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).queryByRole("button", { name: "Admin" })).toBeNull();
    for (const name of ["Components", "Destinations", "Users", "Audit log"]) {
      expect(within(nav).queryByRole("link", { name })).toBeNull();
    }
    expect(within(nav).getByRole("link", { name: "Releases" })).toBeInTheDocument();
  });

  // Each menu item is filtered by its own permission. No built-in role holds only one admin
  // permission, so this uses a synthetic permission set to prove a one-item menu still renders.
  it("shows only the pages a user may open in the Admin menu", async () => {
    server.use(
      http.get("/api/v1/auth/me", () =>
        HttpResponse.json({
          ...releaseAdmin,
          permissions: [...releaseAdmin.permissions, "manage_template"],
        }),
      ),
    );
    renderWithProviders(<App />, "/nope");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    await userEvent.click(within(nav).getByRole("button", { name: "Admin" }));
    const trigger = within(nav).getByRole("button", { name: "Admin" });
    const menu = document.getElementById(trigger.getAttribute("aria-controls")!)!;
    expect(
      within(menu)
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual(["Runbook template"]);
  });

  it("tells assistive tech when an Admin page is the current section", async () => {
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(fullAdmin)),
      http.get("/api/v1/users", () => HttpResponse.json([])),
    );
    renderWithProviders(<App />, "/admin/users");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(
      within(nav).getByRole("button", { name: "Admin (current section)" }),
    ).toBeInTheDocument();
  });

  it("does not claim the Admin section is current elsewhere", async () => {
    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(fullAdmin)));
    renderWithProviders(<App />, "/nope");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("button", { name: "Admin" })).toBeInTheDocument();
  });

  it("offers Change password under the user's name", async () => {
    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(reader)));
    renderWithProviders(<App />, "/nope");
    const trigger = await screen.findByRole("button", { name: /^Dev Admin/ });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(trigger);
    const link = screen.getByRole("link", { name: "Change password" });
    expect(link).toHaveAttribute("href", "/account/password");
    await userEvent.click(link);
    expect(screen.getByTestId("location")).toHaveTextContent("/account/password");
    expect(
      within(screen.getByRole("main")).getByRole("heading", { name: "Change password" }),
    ).toBeInTheDocument();
    // Inside the app: the bar and its navigation stay.
    expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
  });

  it("sends a user who must change their password to the forced page", async () => {
    server.use(
      http.get("/api/v1/auth/me", () =>
        HttpResponse.json({ ...meFixture, must_change_password: true }),
      ),
    );
    renderWithProviders(<App />, "/account/password");
    expect(
      await screen.findByText(/Choose a new password before you continue/),
    ).toBeInTheDocument();
    expect(screen.getByTestId("location")).toHaveTextContent("/change-password");
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
  });

  it("closes on Escape and returns focus to the trigger", async () => {
    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(fullAdmin)));
    renderWithProviders(<App />, "/nope");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const trigger = within(nav).getByRole("button", { name: "Admin" });
    await userEvent.click(trigger);
    await userEvent.tab();
    expect(within(nav).getByRole("link", { name: "Components" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(within(nav).queryByRole("link", { name: "Components" })).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it("closes on a click outside", async () => {
    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(fullAdmin)));
    renderWithProviders(<App />, "/nope");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const trigger = within(nav).getByRole("button", { name: "Admin" });
    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole("heading", { name: "Page not found" }));
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(within(nav).queryByRole("link", { name: "Users" })).toBeNull();
  });

  it("navigates and closes when a link is chosen", async () => {
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(fullAdmin)),
      http.get("/api/v1/components", () => HttpResponse.json([])),
    );
    renderWithProviders(<App />, "/nope");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const trigger = within(nav).getByRole("button", { name: "Admin" });
    await userEvent.click(trigger);
    await userEvent.click(within(nav).getByRole("link", { name: "Components" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/admin/components");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(within(nav).queryByRole("link", { name: "Components" })).toBeNull();
  });

  it("marks Admin as current on an admin page, and the page inside it", async () => {
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(fullAdmin)),
      http.get("/api/v1/components", () => HttpResponse.json([])),
    );
    renderWithProviders(<App />, "/admin/components");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const trigger = within(nav).getByRole("button", { name: "Admin (current section)" });
    expect(trigger).toHaveClass("is-current");
    await userEvent.click(trigger);
    expect(within(nav).getByRole("link", { name: "Components" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(nav).getByRole("link", { name: "Users" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("does not mark Admin as current outside the admin pages", async () => {
    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(fullAdmin)));
    renderWithProviders(<App />, "/nope");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("button", { name: "Admin" })).not.toHaveClass(
      "is-current",
    );
  });

  it("Home still lists every page the user can open", async () => {
    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(fullAdmin)));
    renderWithProviders(<App />, "/");
    const index = await screen.findByRole("list", { name: "Where to go" });
    expect(
      within(index)
        .getAllByRole("link")
        .map((a) => a.textContent),
    ).toEqual([
      "Releases",
      "Components",
      "Destinations",
      "Runbook template",
      "Users",
      "Audit log",
      "System settings",
    ]);
  });

  it("Runbook template page opens for anyone with manage_template", async () => {
    server.use(
      http.get("/api/v1/auth/me", () =>
        HttpResponse.json({
          ...releaseAdmin,
          permissions: ["manage_releases", "manage_template", "update_steps", "view"],
        }),
      ),
      http.get("/api/v1/runbook-template/steps", () => HttpResponse.json([])),
    );
    renderWithProviders(<App />, "/admin/template");
    // The page is lazy-loaded; its first import is slow under a busy test run.
    expect(
      await screen.findByRole(
        "heading",
        { level: 1, name: "Runbook template" },
        { timeout: 5000 },
      ),
    ).toBeInTheDocument();
  });
});
