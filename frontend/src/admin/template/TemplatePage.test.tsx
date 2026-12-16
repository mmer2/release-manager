import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { components } from "../../api/schema";
import { renderWithProviders } from "../../test/render";
import { server } from "../../test/server";
import { TemplatePage } from "./TemplatePage";

type Step = components["schemas"]["TemplateStepOut"];
type Phase = Step["phase"];

const uuid = (n: number) => {
  const d = `${n}`;
  return `${d.repeat(8)}-${d.repeat(4)}-4${d.repeat(3)}-8${d.repeat(3)}-${d.repeat(12)}`;
};

const step = (
  n: number,
  phase: Phase,
  title: string,
  instructions_md = "",
  notes_md = "",
): Step => ({ id: uuid(n), phase, title, instructions_md, notes_md, row_version: 1 });

const backup = step(
  1,
  "pre_deployment",
  "Backup current code",
  "Copy the **live** folder to the backup share.",
  "Ops keeps seven days of backups.",
);
const tag = step(
  2,
  "pre_deployment",
  "Tag release {{release.version}}",
  "```\ngit tag v{{release.version}}\n```",
);
const smoke = step(3, "post_deployment", "Smoke test", "Open the home page and sign in.");
const notify = step(4, "post_deployment", "Notify support");

const apiError = (
  status: number,
  code: string,
  message: string,
  fields?: { field: string; message: string }[],
) => HttpResponse.json({ error: { code, message, fields } }, { status });

/** A mutable server-side list so writes show up on the refetch. */
function serve(initial: Step[]) {
  const state = { steps: initial.map((s) => ({ ...s })), gets: 0 };
  server.use(
    http.get("/api/v1/runbook-template/steps", () => {
      state.gets += 1;
      return HttpResponse.json(state.steps);
    }),
  );
  return state;
}

const section = (name: string) => screen.getByRole("region", { name });
const titlesIn = (name: string) =>
  within(section(name))
    .queryAllByRole("heading", { level: 3 })
    .map((h) => h.textContent);

// jsdom has no layout. dnd-kit's keyboard sensor finds the next step by its rect, so give each
// row a box stacked by its place on the page.
function stackRowsVertically() {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
    this: Element,
  ) {
    const row = this.closest("li");
    const list = row?.parentElement;
    // Each phase list stacks its rows, and Post-deployment's list sits well below
    // Pre-deployment's, as on the page. Anything else (the phase panels) is parked far away
    // so it never wins as the next target.
    const lists = [...document.querySelectorAll("ul")];
    const top =
      row && list
        ? lists.indexOf(list as HTMLUListElement) * 1000 +
          [...list.children].indexOf(row) * 60
        : 99999;
    return {
      x: 0,
      y: top,
      top,
      left: 0,
      bottom: top + 50,
      right: 600,
      width: 600,
      height: 50,
      toJSON: () => ({}),
    } as DOMRect;
  });
}

/** Two frames: the page releases its after-crossing hold one frame after it lays out the move. */
async function afterCrossingSettles() {
  await act(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * After a pointer drag, dnd-kit keeps a capturing click blocker on the shared jsdom document for
 * 50 ms (so the click a real drag produces does nothing). Tests share that document, so a test
 * that ends sooner would let the blocker swallow the next test's first click. Wait it out.
 */
const waitForDragCleanup = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 60)));

/** Opens a step's remove confirm and answers Remove, looking everything up from the screen. */
async function confirmRemove(title: string) {
  await userEvent.click(screen.getByRole("button", { name: `Remove ${title}` }));
  const strip = await screen.findByRole("group", { name: `Remove ${title}` });
  await userEvent.click(within(strip).getByRole("button", { name: "Remove" }));
}

describe("TemplatePage", () => {
  it("lists steps in order with rendered instructions and no numbers", async () => {
    serve([backup, tag, smoke, notify]);
    renderWithProviders(<TemplatePage />);
    await screen.findByRole("heading", { name: "Backup current code" });

    expect(titlesIn("Pre-deployment")).toEqual([
      "Backup current code",
      "Tag release {{release.version}}",
    ]);
    expect(titlesIn("Post-deployment")).toEqual(["Smoke test", "Notify support"]);

    // Instructions are rendered Markdown, not raw source.
    const live = screen.getByText("live");
    expect(live.tagName).toBe("STRONG");
    expect(
      screen.getByText("git tag v{{release.version}}").closest("pre"),
    ).not.toBeNull();
    // Notes are written on release night, so the template neither asks for nor flags them.
    expect(screen.queryByText("Has notes")).toBeNull();
    // No statuses on the template, so no stamp column.
    expect(document.querySelector(".step-stamp")).toBeNull();

    // The list is the order: no ordered-list numbering and no number standing alone in a row.
    expect(document.querySelector("ol")).toBeNull();
    for (const row of screen.getAllByRole("listitem")) {
      for (const el of row.querySelectorAll("*")) {
        expect(el.textContent?.trim()).not.toMatch(/^\d+\.?$/);
      }
    }
    expect(
      screen.getByRole("button", { name: "Reorder Backup current code" }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Edit" })).toHaveLength(4);
  });

  it("labels template step instructions", async () => {
    serve([backup, tag, smoke, notify]);
    renderWithProviders(<TemplatePage />);
    await screen.findByRole("heading", { name: "Backup current code" });
    const row = screen
      .getByRole("heading", { name: "Backup current code" })
      .closest("li")!;
    const group = within(row).getByRole("group", { name: "Instructions" });
    expect(within(group).getByText("live").tagName).toBe("STRONG");
    // The template never folds finished steps: it has no statuses.
    expect(within(row).queryByRole("button", { name: "Show instructions" })).toBeNull();
    const plain = screen.getByRole("heading", { name: "Notify support" }).closest("li")!;
    expect(within(plain).queryByRole("group", { name: "Instructions" })).toBeNull();
  });

  it("shows pre-deployment and post-deployment sections in order", async () => {
    serve([backup, smoke]);
    renderWithProviders(<TemplatePage />);
    await screen.findByRole("heading", { name: "Backup current code" });

    expect(
      screen.getByRole("heading", { level: 1, name: "Runbook template" }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual(["Pre-deployment", "Post-deployment"]);
    expect(screen.queryByRole("heading", { name: "Deployment" })).toBeNull();
    expect(
      within(section("Pre-deployment")).getByRole("button", {
        name: "Add pre-deployment step",
      }),
    ).toBeInTheDocument();
    expect(
      within(section("Post-deployment")).getByRole("button", {
        name: "Add post-deployment step",
      }),
    ).toBeInTheDocument();
  });

  it("shows the empty phase", async () => {
    serve([backup]);
    renderWithProviders(<TemplatePage />);
    expect(await screen.findByText("No post-deployment steps yet.")).toBeInTheDocument();
    expect(screen.queryByText("No pre-deployment steps yet.")).toBeNull();
  });

  it("adds a step at the end of its section", async () => {
    const state = serve([backup, tag, smoke]);
    let body: Record<string, unknown> | undefined;
    server.use(
      http.post("/api/v1/runbook-template/steps", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        const created = step(5, "pre_deployment", body.title as string);
        state.steps.splice(2, 0, created);
        return HttpResponse.json(created, { status: 201 });
      }),
    );
    renderWithProviders(<TemplatePage />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Add pre-deployment step" }),
    );
    const form = screen.getByRole("form", { name: "Add step" });
    expect(section("Pre-deployment")).toContainElement(form);
    // The section decides the phase and new steps go last; dragging places them.
    expect(within(form).queryByRole("radiogroup")).toBeNull();
    expect(within(form).queryByRole("radio")).toBeNull();
    expect(within(form).queryByLabelText("Place after")).toBeNull();
    expect(within(form).queryByRole("combobox")).toBeNull();

    await userEvent.type(
      within(form).getByLabelText("Title"),
      "Put site in maintenance mode",
    );
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText('"Put site in maintenance mode" was added.'),
    ).toBeInTheDocument();
    expect(body).toEqual({
      phase: "pre_deployment",
      title: "Put site in maintenance mode",
      instructions_md: "",
    });
    await waitFor(() =>
      expect(titlesIn("Pre-deployment")).toEqual([
        "Backup current code",
        "Tag release {{release.version}}",
        "Put site in maintenance mode",
      ]),
    );
  });

  it("adds a post-deployment step from its section", async () => {
    const state = serve([backup, smoke]);
    let body: Record<string, unknown> | undefined;
    server.use(
      http.post("/api/v1/runbook-template/steps", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        const created = step(6, "post_deployment", body.title as string);
        state.steps.push(created);
        return HttpResponse.json(created, { status: 201 });
      }),
    );
    renderWithProviders(<TemplatePage />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Add post-deployment step" }),
    );
    const form = screen.getByRole("form", { name: "Add step" });
    expect(section("Post-deployment")).toContainElement(form);

    await userEvent.type(within(form).getByLabelText("Title"), "Notify support");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    expect(await screen.findByText('"Notify support" was added.')).toBeInTheDocument();
    expect(body).toEqual({
      phase: "post_deployment",
      title: "Notify support",
      instructions_md: "",
    });
    await waitFor(() =>
      expect(titlesIn("Post-deployment")).toEqual(["Smoke test", "Notify support"]),
    );
  });

  it("moves a step to the other phase by keyboard", async () => {
    stackRowsVertically();
    const state = serve([backup, tag, smoke]);
    const calls: { method: string; body: unknown }[] = [];
    server.use(
      http.patch(`/api/v1/runbook-template/steps/${tag.id}`, async ({ request }) => {
        calls.push({ method: "PATCH", body: await request.json() });
        const moved = { ...tag, phase: "post_deployment" as const, row_version: 2 };
        state.steps = [backup, smoke, moved];
        return HttpResponse.json(moved);
      }),
      http.post("/api/v1/runbook-template/order", async ({ request }) => {
        calls.push({ method: "ORDER", body: await request.json() });
        const moved = { ...tag, phase: "post_deployment" as const, row_version: 2 };
        state.steps = [backup, moved, smoke];
        return HttpResponse.json(state.steps);
      }),
    );
    renderWithProviders(<TemplatePage />);
    const handle = await screen.findByRole("button", { name: `Reorder ${tag.title}` });
    handle.focus();

    await userEvent.keyboard("[Space]");
    expect(await screen.findByText(`Picked up ${tag.title}.`)).toBeInTheDocument();
    await userEvent.keyboard("[ArrowDown]");
    expect(
      await screen.findByText(`${tag.title} moved to the top of Post-deployment.`),
    ).toBeInTheDocument();
    await userEvent.keyboard("[Space]");

    expect(
      await screen.findByText(`"${tag.title}" moved to Post-deployment.`),
    ).toBeInTheDocument();
    expect(calls).toEqual([
      { method: "PATCH", body: { row_version: 1, phase: "post_deployment" } },
      {
        method: "ORDER",
        body: {
          phase: "post_deployment",
          ids: [tag.id, smoke.id],
          expected_ids: [smoke.id, tag.id],
        },
      },
    ]);
    await waitFor(() =>
      expect(titlesIn("Post-deployment")).toEqual([tag.title, "Smoke test"]),
    );
    expect(titlesIn("Pre-deployment")).toEqual(["Backup current code"]);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: `Reorder ${tag.title}` })).toHaveFocus(),
    );
  });

  it("drops a cross-phase move into the slot it shows, keeping focus on the handle", async () => {
    stackRowsVertically();
    const state = serve([backup, tag, smoke, notify]);
    let ordered: string[] | null = null;
    server.use(
      http.patch(`/api/v1/runbook-template/steps/${tag.id}`, () => {
        const moved = { ...tag, phase: "post_deployment" as const, row_version: 2 };
        state.steps = [backup, smoke, notify, moved];
        return HttpResponse.json(moved);
      }),
      http.post("/api/v1/runbook-template/order", async ({ request }) => {
        ordered = ((await request.json()) as { ids: string[] }).ids;
        return HttpResponse.json(state.steps);
      }),
    );
    renderWithProviders(<TemplatePage />);
    const handle = await screen.findByRole("button", { name: `Reorder ${tag.title}` });
    handle.focus();
    await userEvent.keyboard("[Space]");
    await screen.findByText(`Picked up ${tag.title}.`);
    await userEvent.keyboard("[ArrowDown]");
    await screen.findByText(`${tag.title} moved to the top of Post-deployment.`);

    // The row remounted in the other list; focus came with it, so the carry can go on.
    expect(screen.getByRole("button", { name: `Reorder ${tag.title}` })).toHaveFocus();

    // What the user sees: each Post-deployment row at its laid-out top plus the transform the
    // sorting strategy (or the drag) gives it.
    const shown = [...section("Post-deployment").querySelectorAll("li")]
      .map((li) => {
        const ty = /translate3d\([^,]+,\s*(-?[\d.]+)px/.exec(li.style.transform);
        return {
          title: li.querySelector("h3")!.textContent!,
          y: li.getBoundingClientRect().top + (ty ? Number(ty[1]) : 0),
        };
      })
      .sort((a, b) => a.y - b.y)
      .map((r) => r.title);
    expect(shown).toEqual([tag.title, "Smoke test", "Notify support"]);

    await userEvent.keyboard("[Space]");
    await screen.findByText(`"${tag.title}" moved to Post-deployment.`);
    const titleById = new Map([tag, smoke, notify].map((s) => [s.id, s.title]));
    expect(ordered!.map((id) => titleById.get(id))).toEqual(shown);
  });

  it("moves a step into an empty phase with only the PATCH", async () => {
    stackRowsVertically();
    const state = serve([backup, tag]);
    const calls: string[] = [];
    server.use(
      http.patch(`/api/v1/runbook-template/steps/${tag.id}`, async ({ request }) => {
        calls.push(`PATCH ${JSON.stringify(await request.json())}`);
        const moved = { ...tag, phase: "post_deployment" as const, row_version: 2 };
        state.steps = [backup, moved];
        return HttpResponse.json(moved);
      }),
      http.post("/api/v1/runbook-template/order", () => {
        calls.push("ORDER");
        return HttpResponse.json(state.steps);
      }),
    );
    renderWithProviders(<TemplatePage />);
    const handle = await screen.findByRole("button", { name: `Reorder ${tag.title}` });
    handle.focus();
    await userEvent.keyboard("[Space]");
    await screen.findByText(`Picked up ${tag.title}.`);
    await userEvent.keyboard("[ArrowDown]");
    expect(
      await screen.findByText(`${tag.title} moved to the top of Post-deployment.`),
    ).toBeInTheDocument();
    await userEvent.keyboard("[Space]");

    expect(
      await screen.findByText(`"${tag.title}" moved to Post-deployment.`),
    ).toBeInTheDocument();
    expect(calls).toEqual([`PATCH {"row_version":1,"phase":"post_deployment"}`]);
    await waitFor(() => expect(titlesIn("Post-deployment")).toEqual([tag.title]));
  });

  it("shows Reload when the cross-phase order is stale", async () => {
    stackRowsVertically();
    const state = serve([backup, tag, smoke]);
    server.use(
      http.patch(`/api/v1/runbook-template/steps/${tag.id}`, () => {
        const moved = { ...tag, phase: "post_deployment" as const, row_version: 2 };
        state.steps = [backup, smoke, moved];
        return HttpResponse.json(moved);
      }),
      http.post("/api/v1/runbook-template/order", () =>
        apiError(
          409,
          "stale_row_version",
          "This was changed by someone else. Reload and try again.",
        ),
      ),
    );
    renderWithProviders(<TemplatePage />);
    const handle = await screen.findByRole("button", { name: `Reorder ${tag.title}` });
    handle.focus();
    await userEvent.keyboard("[Space]");
    await screen.findByText(`Picked up ${tag.title}.`);
    await userEvent.keyboard("[ArrowDown]");
    await screen.findByText(`${tag.title} moved to the top of Post-deployment.`);
    await userEvent.keyboard("[Space]");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "This was changed by someone else. Reload and try again.",
    );
    expect(within(alert).getByRole("button", { name: "Reload" })).toBeInTheDocument();
    // The PATCH landed, so the refetch shows the step at the end of its new phase.
    await waitFor(() =>
      expect(titlesIn("Post-deployment")).toEqual(["Smoke test", tag.title]),
    );
    expect(screen.queryByText(`"${tag.title}" moved to Post-deployment.`)).toBeNull();
  });

  it("cancels a pointer drop outside both phases", async () => {
    stackRowsVertically();
    serve([backup, tag, smoke]);
    const writes: string[] = [];
    server.use(
      http.patch(/\/api\/v1\/runbook-template\/steps\/.+/, () => {
        writes.push("PATCH");
        return HttpResponse.json({});
      }),
      http.post("/api/v1/runbook-template/order", () => {
        writes.push("ORDER");
        return HttpResponse.json([]);
      }),
    );
    renderWithProviders(<TemplatePage />);
    const handle = await screen.findByRole("button", { name: `Reorder ${tag.title}` });
    const at = (clientX: number, clientY: number) => ({
      clientX,
      clientY,
      isPrimary: true,
      button: 0,
    });
    fireEvent.pointerDown(handle, at(10, 70));
    // Far below both panels (the mock parks them well out of the way).
    fireEvent.pointerMove(document, at(10, 5000));
    fireEvent.pointerMove(document, at(12, 5005));
    expect(await screen.findByText(`Picked up ${tag.title}.`)).toBeInTheDocument();
    fireEvent.pointerUp(document, at(12, 5005));
    await waitForDragCleanup();

    expect(
      await screen.findByText(`${tag.title} is back where it was.`),
    ).toBeInTheDocument();
    expect(writes).toEqual([]);
    expect(titlesIn("Pre-deployment")).toEqual([backup.title, tag.title]);
    expect(titlesIn("Post-deployment")).toEqual(["Smoke test"]);
  });

  it("holds Edit and Add while a remove is in flight, and still reports it", async () => {
    const state = serve([backup, tag, smoke]);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.delete(`/api/v1/runbook-template/steps/${backup.id}`, async () => {
        await gate;
        state.steps = [tag, smoke];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderWithProviders(<TemplatePage />);
    await screen.findByRole("heading", { name: backup.title });
    await confirmRemove(backup.title);

    const tagRow = screen.getByRole("heading", { name: tag.title }).closest("li")!;
    const edit = within(tagRow).getByRole("button", { name: "Edit" });
    await waitFor(() => expect(edit).toHaveAttribute("aria-disabled", "true"));
    await userEvent.click(edit);
    expect(screen.queryByRole("form")).toBeNull();
    const add = screen.getByRole("button", { name: "Add post-deployment step" });
    expect(add).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(add);
    expect(screen.queryByRole("form")).toBeNull();

    release();
    expect(await screen.findByText(`"${backup.title}" was removed.`)).toBeInTheDocument();
    await waitFor(() => expect(titlesIn("Pre-deployment")).toEqual([tag.title]));
    expect(within(tagRow).getByRole("button", { name: "Edit" })).toHaveAttribute(
      "aria-disabled",
      "false",
    );
  });

  it("returns focus to the row's Remove when a remove fails", async () => {
    serve([backup, tag]);
    server.use(
      http.delete(`/api/v1/runbook-template/steps/${backup.id}`, () =>
        apiError(
          409,
          "stale_row_version",
          "This was changed by someone else. Reload and try again.",
        ),
      ),
    );
    renderWithProviders(<TemplatePage />);
    await screen.findByRole("heading", { name: backup.title });
    await confirmRemove(backup.title);

    const alert = await screen.findByRole("alert");
    expect(within(alert).getByRole("button", { name: "Reload" })).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: `Remove ${backup.title}` }),
      ).toHaveFocus(),
    );
  });

  it("holds Edit on other rows while a form is dirty", async () => {
    serve([backup, tag]);
    renderWithProviders(<TemplatePage />);
    const row = (await screen.findByRole("heading", { name: backup.title })).closest(
      "li",
    )!;
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    await userEvent.type(screen.getByLabelText("Title"), " now");
    const tagRow = screen.getByRole("heading", { name: tag.title }).closest("li")!;
    const otherEdit = within(tagRow).getByRole("button", { name: "Edit" });
    expect(otherEdit).toHaveAttribute("aria-disabled", "true");
    expect(otherEdit).toHaveAccessibleDescription("Save or cancel your changes first.");
    await userEvent.click(otherEdit);
    // The unsaved edit survives.
    expect(
      screen.getByRole("form", { name: `Edit ${backup.title}` }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toHaveValue(`${backup.title} now`);
  });

  it("announces a cross-phase move after the step it follows", async () => {
    stackRowsVertically();
    serve([backup, tag, smoke]);
    renderWithProviders(<TemplatePage />);
    const handle = await screen.findByRole("button", { name: `Reorder ${tag.title}` });
    handle.focus();
    await userEvent.keyboard("[Space]");
    await screen.findByText(`Picked up ${tag.title}.`);
    await userEvent.keyboard("[ArrowDown]");
    await screen.findByText(`${tag.title} moved to the top of Post-deployment.`);
    // The page ignores moves for a frame after a crossing, while the moved row is laid out;
    // a key sent inside that frame is dropped, so wait it out as a person would.
    await afterCrossingSettles();
    await userEvent.keyboard("[ArrowDown]");
    expect(
      await screen.findByText(`${tag.title} moved to Post-deployment, after Smoke test.`),
    ).toBeInTheDocument();
    await userEvent.keyboard("[Escape]");
    expect(
      await screen.findByText(`${tag.title} is back where it was.`),
    ).toBeInTheDocument();
    expect(titlesIn("Pre-deployment")).toEqual([backup.title, tag.title]);
  });

  it("shows server placeholder errors on the right field", async () => {
    serve([backup]);
    const message =
      "{{destination.code}} can't be used here: global template steps run once per release.";
    server.use(
      http.post("/api/v1/runbook-template/steps", () =>
        apiError(422, "validation_error", "Check the highlighted fields.", [
          { field: "instructions_md", message },
        ]),
      ),
    );
    renderWithProviders(<TemplatePage />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Add pre-deployment step" }),
    );
    const form = screen.getByRole("form", { name: "Add step" });
    await userEvent.type(within(form).getByLabelText("Title"), "Deploy");
    const instructions = within(form).getByLabelText("Instructions");
    // Braces are user-event syntax; double them to type literally.
    await userEvent.type(instructions, "Deploy to {{{{destination.code}}");
    const tabs = within(form).getByRole("tablist", { name: "Instructions view" });
    await userEvent.click(within(tabs).getByRole("tab", { name: "Preview" }));
    expect(instructions).not.toBeVisible();

    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    expect(await within(form).findByText(message)).toBeInTheDocument();
    expect(within(tabs).getByRole("tab", { name: "Write" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(instructions).toBeVisible();
    expect(instructions).toHaveAttribute("aria-invalid", "true");
    expect(instructions).toHaveAccessibleDescription(
      expect.stringContaining(message) as unknown as string,
    );
    expect(within(form).getByLabelText("Title")).not.toHaveAttribute("aria-invalid");
    expect(within(form).queryByLabelText("Notes")).toBeNull();
  });

  it("checks only that the title is not blank", async () => {
    serve([backup]);
    let posted = false;
    server.use(
      http.post("/api/v1/runbook-template/steps", () => {
        posted = true;
        return HttpResponse.json({});
      }),
    );
    renderWithProviders(<TemplatePage />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Add pre-deployment step" }),
    );
    const form = screen.getByRole("form", { name: "Add step" });
    await userEvent.type(within(form).getByLabelText("Title"), "   ");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(within(form).getByLabelText("Title")).toHaveAttribute("aria-invalid", "true");
    expect(within(form).getByText("Use 1–200 characters.")).toBeInTheDocument();
    expect(posted).toBe(false);
  });

  it("previews markdown in the Preview tab", async () => {
    serve([backup]);
    renderWithProviders(<TemplatePage />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Add pre-deployment step" }),
    );
    const form = screen.getByRole("form", { name: "Add step" });
    expect(within(form).getByLabelText("Instructions")).toHaveAccessibleDescription(
      "Use {{release.version}} for the release's version.",
    );
    const tabs = within(form).getByRole("tablist", { name: "Instructions view" });
    const write = within(tabs).getByRole("tab", { name: "Write" });
    const preview = within(tabs).getByRole("tab", { name: "Preview" });
    expect(write).toHaveAttribute("aria-selected", "true");
    expect(preview).toHaveAttribute("tabindex", "-1");

    await userEvent.click(preview);
    // Only the selected panel is exposed; the Notes field's preview stays hidden.
    expect(
      within(within(form).getByRole("tabpanel", { name: "Preview" })).getByText(
        "Nothing to preview.",
      ),
    ).toBeInTheDocument();

    await userEvent.click(write);
    await userEvent.type(
      within(form).getByLabelText("Instructions"),
      "Run **backup** first",
    );
    // Roving focus: arrow keys move between the tabs and select them.
    write.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(preview).toHaveFocus();
    expect(preview).toHaveAttribute("aria-selected", "true");
    const panel = within(form).getByRole("tabpanel", { name: "Preview" });
    expect(within(panel).getByText("backup").tagName).toBe("STRONG");
  });

  it("removes a step after inline confirmation", async () => {
    const state = serve([backup, tag]);
    let deleted: string | null = null;
    server.use(
      http.delete(`/api/v1/runbook-template/steps/${backup.id}`, ({ request }) => {
        deleted = new URL(request.url).searchParams.get("row_version");
        state.steps = [tag];
        return new HttpResponse(null, { status: 204 });
      }),
    );
    renderWithProviders(<TemplatePage />);
    const row = (await screen.findByRole("heading", { name: backup.title })).closest(
      "li",
    )!;
    const removeButton = () =>
      within(row).getByRole("button", { name: `Remove ${backup.title}` });

    // The edit form carries no remove control; Remove sits beside Edit on the row.
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    const form = screen.getByRole("form", { name: `Edit ${backup.title}` });
    expect(within(form).queryByRole("button", { name: /remove/i })).toBeNull();
    expect(within(form).queryByRole("radiogroup")).toBeNull();
    expect(within(form).queryByLabelText("Place after")).toBeNull();
    await userEvent.click(within(form).getByRole("button", { name: "Cancel" }));

    expect(removeButton()).toHaveClass("btn-danger-quiet", "btn-small");
    await userEvent.click(removeButton());

    expect(
      within(row).getByText(`Remove "${backup.title}" from the template?`),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    // The row's own actions stay in place, held, while the question is open.
    expect(within(row).getByRole("button", { name: "Edit" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(removeButton()).toHaveAttribute("aria-disabled", "true");
    expect(within(row).getByRole("button", { name: "Keep" })).toHaveFocus();
    await userEvent.click(within(row).getByRole("button", { name: "Keep" }));
    expect(removeButton()).toHaveFocus();

    // Escape answers Keep too.
    await userEvent.click(removeButton());
    await userEvent.keyboard("{Escape}");
    expect(within(row).queryByText(/from the template\?$/)).toBeNull();
    expect(removeButton()).toHaveFocus();

    await userEvent.click(removeButton());
    await userEvent.click(within(row).getByRole("button", { name: "Remove" }));

    expect(await screen.findByText(`"${backup.title}" was removed.`)).toBeInTheDocument();
    expect(deleted).toBe("1");
    await waitFor(() => expect(titlesIn("Pre-deployment")).toEqual([tag.title]));
    // Focus moves on to the next step in the section.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: `Reorder ${tag.title}` })).toHaveFocus(),
    );
  });

  it("holds removal while the form is dirty", async () => {
    serve([backup, tag]);
    renderWithProviders(<TemplatePage />);
    const row = (await screen.findByRole("heading", { name: backup.title })).closest(
      "li",
    )!;
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    await userEvent.type(screen.getByLabelText("Title"), " now");
    const remove = screen.getByRole("button", { name: `Remove ${tag.title}` });
    expect(remove).toHaveAttribute("aria-disabled", "true");
    expect(remove).toHaveAccessibleDescription("Save or cancel your changes first.");
    await userEvent.click(remove);
    expect(screen.queryByText(/from the template\?$/)).toBeNull();
    // The reason shows in both panels, where the held controls are, each with its own id.
    for (const name of ["Pre-deployment", "Post-deployment"]) {
      const caption = within(section(name)).getByText(
        "Save or cancel your changes first.",
      );
      expect(caption).toHaveClass("phase-held");
      expect(caption).not.toHaveClass("sr-only");
    }
    // Held by unsaved edits, so the controls say "refused", not "busy".
    expect(remove).toHaveAttribute("data-held", "edit");
    expect(screen.getByRole("button", { name: `Reorder ${tag.title}` })).toHaveAttribute(
      "data-held",
      "edit",
    );
    for (const el of document.querySelectorAll("[aria-describedby]")) {
      for (const id of el.getAttribute("aria-describedby")!.split(" ")) {
        expect(document.getElementById(id)).not.toBeNull();
      }
    }
  });

  it("reorders with the keyboard", async () => {
    stackRowsVertically();
    const state = serve([backup, tag, smoke]);
    const orders: unknown[] = [];
    server.use(
      http.post("/api/v1/runbook-template/order", async ({ request }) => {
        orders.push(await request.json());
        state.steps = [tag, backup, smoke];
        return HttpResponse.json(state.steps);
      }),
    );
    renderWithProviders(<TemplatePage />);
    const handle = await screen.findByRole("button", {
      name: "Reorder Backup current code",
    });
    handle.focus();

    await userEvent.keyboard("[Space]");
    expect(await screen.findByText("Picked up Backup current code.")).toBeInTheDocument();
    await userEvent.keyboard("[ArrowDown]");
    expect(
      await screen.findByText(
        "Backup current code moved after Tag release {{release.version}}.",
      ),
    ).toBeInTheDocument();
    await userEvent.keyboard("[Space]");
    expect(await screen.findByText("Backup current code dropped.")).toBeInTheDocument();

    expect(await screen.findByText("Order saved.")).toBeInTheDocument();
    expect(orders).toEqual([
      {
        phase: "pre_deployment",
        ids: [tag.id, backup.id],
        expected_ids: [backup.id, tag.id],
      },
    ]);
    expect(titlesIn("Pre-deployment")).toEqual([tag.title, backup.title]);
    expect(
      screen.getByRole("button", { name: "Reorder Backup current code" }),
    ).toHaveFocus();
    // No position is ever announced.
    for (const text of screen.getAllByText(/Backup current code/)) {
      expect(text.textContent).not.toMatch(/position|\bof \d/i);
    }
  });

  it("keeps the other phase on screen after a reorder", async () => {
    stackRowsVertically();
    const state = serve([backup, tag, smoke, notify]);
    server.use(
      // The real endpoint answers with the whole template, pre-deployment first.
      http.post("/api/v1/runbook-template/order", () => {
        state.steps = [tag, backup, smoke, notify];
        return HttpResponse.json(state.steps);
      }),
    );
    renderWithProviders(<TemplatePage />);
    const handle = await screen.findByRole("button", {
      name: "Reorder Backup current code",
    });
    handle.focus();

    await userEvent.keyboard("[Space]");
    await screen.findByText("Picked up Backup current code.");
    await userEvent.keyboard("[ArrowDown]");
    await screen.findByText(
      "Backup current code moved after Tag release {{release.version}}.",
    );
    await userEvent.keyboard("[Space]");

    expect(await screen.findByText("Order saved.")).toBeInTheDocument();
    expect(titlesIn("Pre-deployment")).toEqual([tag.title, backup.title]);
    expect(titlesIn("Post-deployment")).toEqual([smoke.title, notify.title]);
  });

  it("holds reordering while the form is dirty", async () => {
    stackRowsVertically();
    serve([backup, tag]);
    let ordered = false;
    server.use(
      http.post("/api/v1/runbook-template/order", () => {
        ordered = true;
        return HttpResponse.json([]);
      }),
    );
    renderWithProviders(<TemplatePage />);
    const row = (await screen.findByRole("heading", { name: tag.title })).closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    await userEvent.type(screen.getByLabelText("Title"), " now");

    const handle = screen.getByRole("button", { name: "Reorder Backup current code" });
    expect(handle).toHaveAttribute("aria-disabled", "true");
    expect(handle).toHaveAccessibleDescription(
      expect.stringContaining("Save or cancel your changes first.") as unknown as string,
    );
    handle.focus();
    await userEvent.keyboard("[Space][ArrowDown][Space]");
    expect(screen.queryByText("Picked up Backup current code.")).toBeNull();
    expect(ordered).toBe(false);
    expect(titlesIn("Pre-deployment")).toEqual([backup.title, tag.title]);
  });

  it("shows Reload on a stale order", async () => {
    stackRowsVertically();
    const state = serve([backup, tag]);
    server.use(
      http.post("/api/v1/runbook-template/order", () =>
        apiError(
          409,
          "stale_row_version",
          "This was changed by someone else. Reload and try again.",
        ),
      ),
    );
    renderWithProviders(<TemplatePage />);
    const handle = await screen.findByRole("button", {
      name: "Reorder Backup current code",
    });
    handle.focus();
    await userEvent.keyboard("[Space]");
    await screen.findByText("Picked up Backup current code.");
    await userEvent.keyboard("[ArrowDown]");
    await screen.findByText(/^Backup current code moved after/);
    await userEvent.keyboard("[Space]");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "This was changed by someone else. Reload and try again.",
    );
    // The screen goes back to the order it had before the drop.
    expect(titlesIn("Pre-deployment")).toEqual([backup.title, tag.title]);

    const gets = state.gets;
    state.steps = [tag, backup];
    await userEvent.click(within(alert).getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(state.gets).toBeGreaterThan(gets));
    await waitFor(() =>
      expect(titlesIn("Pre-deployment")).toEqual([tag.title, backup.title]),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
