import { screen } from "@testing-library/react";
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
});
