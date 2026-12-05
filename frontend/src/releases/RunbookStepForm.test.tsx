import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { createQueryClient } from "../api/queryClient";
import type { components } from "../api/schema";
import { server } from "../test/server";
import { RunbookStepForm } from "./RunbookStepForm";

type RunbookDestination = components["schemas"]["RunbookDestinationOut"];

const BASE = "/api/v1/releases/2524";

function destination(code: string, name: string): RunbookDestination {
  return {
    id: `rd-${code.toLowerCase()}`,
    destination: { id: `d-${code.toLowerCase()}`, name, code, is_active: true },
    planned_on: null,
    status: "not_started",
    done_count: 0,
    total_count: 0,
    started_at: null,
    completed_at: null,
    phases: { pre_deployment: [], deployment: [], post_deployment: [] },
  };
}
const AU = destination("AU", "Australia");
const EU = destination("EU", "Europe");
const US = destination("US", "United States");

/** Captures the add-step body the form sends. */
function captureAdd() {
  const sent: { body?: Record<string, unknown> } = {};
  server.use(
    http.post(`${BASE}/runbook/steps`, async ({ request }) => {
      sent.body = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json([], { status: 201 });
    }),
  );
  return sent;
}

/** The form with props that can change underneath it, as the Runbook tab's refetch does. */
function renderForm(destinations: RunbookDestination[]) {
  const client = createQueryClient();
  const onDirtyChange = vi.fn();
  const onSaved = vi.fn();
  const form = (list: RunbookDestination[]) => (
    <RunbookStepForm
      version="2524"
      destinations={list}
      onSaved={onSaved}
      onDone={() => undefined}
      onDirtyChange={onDirtyChange}
    />
  );
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const view = render(form(destinations), { wrapper });
  return {
    onDirtyChange,
    onSaved,
    setDestinations: (list: RunbookDestination[]) => view.rerender(form(list)),
  };
}

const boxes = () =>
  within(screen.getByRole("group", { name: "Destinations" })).getAllByRole("checkbox");

describe("Add step form", () => {
  it("drops a destination removed while the form is open", async () => {
    const sent = captureAdd();
    const { setDestinations, onSaved } = renderForm([AU, EU, US]);

    setDestinations([AU, EU]);
    expect(boxes()).toHaveLength(2);
    await userEvent.type(screen.getByLabelText("Title"), "Recycle app pool");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await vi.waitFor(() => expect(onSaved).toHaveBeenCalledWith("Recycle app pool"));
    expect(sent.body?.destination_ids).toEqual(["rd-au", "rd-eu"]);
  });

  it("keeps a narrowed choice when a ticked destination goes away", async () => {
    const sent = captureAdd();
    const { setDestinations, onSaved } = renderForm([AU, EU, US]);

    await userEvent.click(screen.getByRole("checkbox", { name: /Europe/ }));
    setDestinations([AU, EU]);
    await userEvent.type(screen.getByLabelText("Title"), "Recycle app pool");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(sent.body?.destination_ids).toEqual(["rd-au"]);
  });

  it("takes in a destination added while every box is ticked, staying clean", async () => {
    const sent = captureAdd();
    const { setDestinations, onDirtyChange, onSaved } = renderForm([AU, EU]);

    setDestinations([AU, EU, US]);
    const ticks = boxes();
    expect(ticks).toHaveLength(3);
    for (const box of ticks) expect(box).toBeChecked();
    expect(onDirtyChange).not.toHaveBeenCalledWith(true);

    await userEvent.type(screen.getByLabelText("Title"), "Recycle app pool");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(sent.body?.destination_ids).toEqual(["rd-au", "rd-eu", "rd-us"]);
  });
});
