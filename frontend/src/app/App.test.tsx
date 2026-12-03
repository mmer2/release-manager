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
  permissions: [...meFixture.permissions, "manage_template", "manage_releases"],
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
    ).toEqual(["Components", "Destinations", "Runbook template", "Users", "Audit log"]);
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
    ["Release Admin without the template permission", releaseAdmin],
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

  // Release Admins hold manage_template (backend roles.py), so their menu has that one page.
  it("gives a Release Admin with the template permission the menu with that one page", async () => {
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
    const trigger = within(nav).getByRole("button", { name: "Admin" });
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
    ]);
  });

  it("Runbook template page opens for a Release Admin with manage_template", async () => {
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
