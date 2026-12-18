import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import type { components } from "../api/schema";
import { server } from "../test/server";
import { LIVE_REFRESH_MS, useReorderRunbook, useRunbook } from "./api";

type Runbook = components["schemas"]["RunbookOut"];
type Step = components["schemas"]["RunbookStepOut"];

const BASE = "/api/v1/releases/2524";
const admin = { id: "p-1", display_name: "Dev Admin" };

const step = (id: string): Step => ({
  id,
  phase: "pre_deployment",
  title: id,
  instructions_md: "",
  notes_md: "",
  pipeline_url: "",
  source: "template",
  component: null,
  added_by: admin,
  row_version: 1,
  status: "not_started",
  status_reason: null,
  started: null,
  completed: null,
  last_failed: null,
  last_failure_reason: null,
  notes_updated: null,
  has_started: false,
});

const runbook = (ids: string[]): Runbook => ({
  destinations: [
    {
      id: "rd-au",
      destination: { id: "d-au", name: "Australia", code: "AU", is_active: true },
      planned_on: null,
      status: "not_started",
      done_count: 0,
      total_count: ids.length,
      started_at: null,
      completed_at: null,
      phases: { pre_deployment: ids.map(step), deployment: [], post_deployment: [] },
    },
  ],
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useRunbook polling", () => {
  it("waits while a runbook write is in flight, so a poll can't undo a dropped order", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let served = runbook(["backup", "tag"]);
    let gets = 0;
    let answer: (() => void) | undefined;
    server.use(
      http.get(`${BASE}/runbook`, () => {
        gets += 1;
        return HttpResponse.json(served);
      }),
      http.post(`${BASE}/runbook/order`, async () => {
        await new Promise<void>((resolve) => (answer = resolve));
        served = runbook(["tag", "backup"]);
        return HttpResponse.json(served.destinations[0]);
      }),
      http.get(BASE, () => HttpResponse.json({})),
      http.get("/api/v1/audit", () => HttpResponse.json({ items: [] })),
    );
    const client = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(
      () => ({ runbook: useRunbook("2524", true), reorder: useReorderRunbook("2524") }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.runbook.data).toBeDefined());
    const order = () =>
      result.current.runbook.data?.destinations[0].phases.pre_deployment.map((s) => s.id);

    act(() =>
      result.current.reorder.mutate({
        release_destination_id: "rd-au",
        phase: "pre_deployment",
        ids: ["tag", "backup"],
        expected_ids: ["backup", "tag"],
      }),
    );
    await waitFor(() => expect(answer).toBeDefined());
    expect(order()).toEqual(["tag", "backup"]);

    // Two polls' worth of time with the write still out: none is sent, so the dropped order
    // is never replaced by the order from before the write.
    const before = gets;
    await act(() => vi.advanceTimersByTimeAsync(LIVE_REFRESH_MS * 2 + 100));
    expect(gets).toBe(before);
    expect(order()).toEqual(["tag", "backup"]);

    answer!();
    await waitFor(() => expect(result.current.reorder.isSuccess).toBe(true));
    expect(order()).toEqual(["tag", "backup"]);
  });
});
