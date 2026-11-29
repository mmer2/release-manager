import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { renderWithProviders } from "../test/render";
import { meFixture, server } from "../test/server";
import { App } from "./App";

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
    const releaseAdmin = {
      ...meFixture,
      role: "release_admin",
      permissions: ["manage_releases", "update_steps", "view"],
    };
    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(releaseAdmin)));
    renderWithProviders(<App />, "/admin/audit");
    expect(
      await screen.findByText("You don't have access to this page."),
    ).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).queryByRole("link", { name: "Audit log" })).toBeNull();
  });

  it("shows the audit log link to Administrators", async () => {
    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)));
    renderWithProviders(<App />, "/nope");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Audit log" })).toBeInTheDocument();
  });

  it("Components link is visible only with manage_catalogue", async () => {
    const releaseAdmin = {
      ...meFixture,
      role: "release_admin",
      permissions: ["manage_releases", "update_steps", "view"],
    };
    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(releaseAdmin)));
    const first = renderWithProviders(<App />, "/nope");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).queryByRole("link", { name: "Components" })).toBeNull();
    first.unmount();

    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)));
    renderWithProviders(<App />, "/nope");
    const adminNav = await screen.findByRole("navigation", { name: "Main" });
    expect(
      within(adminNav).getByRole("link", { name: "Components" }),
    ).toBeInTheDocument();
  });

  it("Destinations link is visible only with manage_catalogue", async () => {
    const releaseAdmin = {
      ...meFixture,
      role: "release_admin",
      permissions: ["manage_releases", "update_steps", "view"],
    };
    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(releaseAdmin)));
    const first = renderWithProviders(<App />, "/nope");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).queryByRole("link", { name: "Destinations" })).toBeNull();
    first.unmount();

    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(meFixture)));
    renderWithProviders(<App />, "/nope");
    const adminNav = await screen.findByRole("navigation", { name: "Main" });
    expect(
      within(adminNav).getByRole("link", { name: "Destinations" }),
    ).toBeInTheDocument();
  });
  it("Runbook template link only with manage_template", async () => {
    const contributor = {
      ...meFixture,
      role: "contributor",
      permissions: ["update_steps", "view"],
    };
    server.use(http.get("/api/v1/auth/me", () => HttpResponse.json(contributor)));
    const first = renderWithProviders(<App />, "/admin/template");
    expect(
      await screen.findByText("You don't have access to this page."),
    ).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).queryByRole("link", { name: "Runbook template" })).toBeNull();
    first.unmount();

    const releaseAdmin = {
      ...meFixture,
      role: "release_admin",
      permissions: ["manage_releases", "manage_template", "update_steps", "view"],
    };
    server.use(
      http.get("/api/v1/auth/me", () => HttpResponse.json(releaseAdmin)),
      http.get("/api/v1/runbook-template/steps", () => HttpResponse.json([])),
    );
    renderWithProviders(<App />, "/admin/template");
    const adminNav = await screen.findByRole("navigation", { name: "Main" });
    expect(
      within(adminNav).getByRole("link", { name: "Runbook template" }),
    ).toHaveAttribute("href", "/admin/template");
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
