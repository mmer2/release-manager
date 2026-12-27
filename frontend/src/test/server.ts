import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

export const meFixture = {
  id: "0b0e7c1e-8f56-4f5a-9d5f-2f2d4c1a9a11",
  username: "admin",
  display_name: "Dev Admin",
  role: "admin",
  permissions: ["manage_users", "manage_catalogue", "view", "view_audit"],
  must_change_password: false,
  csrf_token: "csrf-1",
};

export const unauthenticated = () =>
  HttpResponse.json(
    { error: { code: "unauthenticated", message: "Sign in to continue." } },
    { status: 401 },
  );

// Default: nobody is signed in. Tests override per case with server.use().
export const server = setupServer(
  http.get("/api/v1/auth/me", unauthenticated),
  http.get("/api/v1/release-activity", () => HttpResponse.json([])),
  http.post("/api/v1/auth/logout", () => new HttpResponse(null, { status: 204 })),
);
