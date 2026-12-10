import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { server } from "../test/server";
import { ApiError, apiFetch, setCsrfToken } from "./client";

describe("apiFetch", () => {
  it("returns undefined for an empty 202", async () => {
    server.use(http.post("/api/v1/thing", () => new HttpResponse(null, { status: 202 })));
    await expect(
      apiFetch("/api/v1/thing", { method: "POST", body: {} }),
    ).resolves.toBeUndefined();
  });

  it("sends csrf header on POST", async () => {
    let seen: Headers | undefined;
    server.use(
      http.post("/api/v1/thing", ({ request }) => {
        seen = request.headers;
        return HttpResponse.json({ ok: true });
      }),
    );
    setCsrfToken("tok-123");
    await apiFetch("/api/v1/thing", { method: "POST", body: { a: 1 } });
    expect(seen?.get("x-csrf-token")).toBe("tok-123");
    expect(seen?.get("content-type")).toContain("application/json");
  });

  it("does not send csrf header on GET", async () => {
    let seen: Headers | undefined;
    server.use(
      http.get("/api/v1/thing", ({ request }) => {
        seen = request.headers;
        return HttpResponse.json({});
      }),
    );
    setCsrfToken("tok-123");
    await apiFetch("/api/v1/thing");
    expect(seen?.get("x-csrf-token")).toBeNull();
  });

  it("throws ApiError with code", async () => {
    server.use(
      http.post("/api/v1/thing", () =>
        HttpResponse.json(
          {
            error: {
              code: "weak_password",
              message: "Too weak.",
              fields: [{ field: "new_password", message: "Too short." }],
            },
          },
          { status: 422 },
        ),
      ),
    );
    const err = await apiFetch("/api/v1/thing", { method: "POST", body: {} }).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ApiError);
    const apiErr = err as ApiError;
    expect(apiErr.status).toBe(422);
    expect(apiErr.code).toBe("weak_password");
    expect(apiErr.message).toBe("Too weak.");
    expect(apiErr.fields).toEqual([{ field: "new_password", message: "Too short." }]);
  });

  it("sets background header", async () => {
    let seen: Headers | undefined;
    server.use(
      http.get("/api/v1/thing", ({ request }) => {
        seen = request.headers;
        return HttpResponse.json({});
      }),
    );
    await apiFetch("/api/v1/thing", { background: true });
    expect(seen?.get("x-background-refresh")).toBe("1");
  });

  it("returns undefined for 204", async () => {
    server.use(http.post("/api/v1/thing", () => new HttpResponse(null, { status: 204 })));
    await expect(apiFetch("/api/v1/thing", { method: "POST" })).resolves.toBeUndefined();
  });

  it("sends Content-Type only when there is a body", async () => {
    const seen: Record<string, Headers> = {};
    server.use(
      http.post("/api/v1/with", ({ request }) => {
        seen.with = request.headers;
        return HttpResponse.json({});
      }),
      http.post("/api/v1/without", ({ request }) => {
        seen.without = request.headers;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await apiFetch("/api/v1/with", { method: "POST", body: { a: 1 } });
    await apiFetch("/api/v1/without", { method: "POST" });
    expect(seen.with.get("content-type")).toContain("application/json");
    expect(seen.without.get("content-type")).toBeNull();
  });
});
