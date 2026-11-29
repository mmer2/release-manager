import { screen, waitFor, within } from "@testing-library/react";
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
// row a box stacked by its place in the list.
function stackRowsVertically() {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
    this: Element,
  ) {
    const row = this.closest("li");
    const index = row?.parentElement ? [...row.parentElement.children].indexOf(row) : 0;
    const top = index * 60;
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

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
});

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
    expect(screen.getByText("Has notes")).toBeInTheDocument();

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

  it("shows pre-deployment, deployment and post-deployment sections in order", async () => {
    serve([backup, smoke]);
    renderWithProviders(<TemplatePage />);
    await screen.findByRole("heading", { name: "Backup current code" });

    expect(
      screen.getByRole("heading", { level: 1, name: "Runbook template" }),
    ).toBeInTheDocument();
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual(["Pre-deployment", "Deployment", "Post-deployment"]);
    expect(
      within(section("Deployment")).getByText(
        "Component deploy steps and one-off steps go here, in each release's runbook.",
      ),
    ).toBeInTheDocument();
    expect(within(section("Deployment")).queryByRole("button")).toBeNull();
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

  it("adds a step after a chosen step", async () => {
    const state = serve([backup, tag]);
    let body: Record<string, unknown> | undefined;
    server.use(
      http.post("/api/v1/runbook-template/steps", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        const created = step(5, "pre_deployment", body.title as string);
        state.steps.splice(1, 0, created);
        return HttpResponse.json(created, { status: 201 });
      }),
    );
    renderWithProviders(<TemplatePage />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Add pre-deployment step" }),
    );
    const form = screen.getByRole("form", { name: "Add step" });
    expect(within(form).getByRole("radio", { name: "Pre-deployment" })).toBeChecked();
    const placeAfter = within(form).getByLabelText("Place after");
    expect(placeAfter).toHaveValue("");
    expect(
      within(placeAfter)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["At the end", "Backup current code", "Tag release {{release.version}}"]);

    await userEvent.type(
      within(form).getByLabelText("Title"),
      "Put site in maintenance mode",
    );
    await userEvent.selectOptions(placeAfter, "Backup current code");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText('"Put site in maintenance mode" was added.'),
    ).toBeInTheDocument();
    expect(body).toEqual({
      phase: "pre_deployment",
      title: "Put site in maintenance mode",
      instructions_md: "",
      notes_md: "",
      after_step_id: backup.id,
    });
    await waitFor(() =>
      expect(titlesIn("Pre-deployment")).toEqual([
        "Backup current code",
        "Put site in maintenance mode",
        "Tag release {{release.version}}",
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
    expect(within(form).getByRole("radio", { name: "Post-deployment" })).toBeChecked();
    expect(
      within(within(form).getByLabelText("Place after"))
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["At the end", "Smoke test"]);

    await userEvent.type(within(form).getByLabelText("Title"), "Notify support");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    expect(await screen.findByText('"Notify support" was added.')).toBeInTheDocument();
    expect(body).toEqual({
      phase: "post_deployment",
      title: "Notify support",
      instructions_md: "",
      notes_md: "",
    });
    await waitFor(() =>
      expect(titlesIn("Post-deployment")).toEqual(["Smoke test", "Notify support"]),
    );
  });

  it("moves a step to the other phase from the edit form", async () => {
    const state = serve([backup, tag, smoke]);
    let body: unknown;
    server.use(
      http.patch(`/api/v1/runbook-template/steps/${tag.id}`, async ({ request }) => {
        body = await request.json();
        const moved = { ...tag, phase: "post_deployment" as const, row_version: 2 };
        state.steps = [backup, smoke, moved];
        return HttpResponse.json(moved);
      }),
    );
    renderWithProviders(<TemplatePage />);
    const row = (await screen.findByRole("heading", { name: tag.title })).closest("li")!;
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));

    const form = screen.getByRole("form", { name: `Edit ${tag.title}` });
    expect(within(form).queryByLabelText("Place after")).toBeNull();
    const post = within(form).getByRole("radio", { name: "Post-deployment" });
    expect(
      within(form).getByRole("radiogroup", { name: "Phase" }),
    ).toHaveAccessibleDescription("Moves the step to the end of that phase.");
    await userEvent.click(post);
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));

    expect(await screen.findByText(`"${tag.title}" was saved.`)).toBeInTheDocument();
    expect(body).toEqual({ row_version: 1, phase: "post_deployment" });
    await waitFor(() =>
      expect(titlesIn("Post-deployment")).toEqual(["Smoke test", tag.title]),
    );
    expect(titlesIn("Pre-deployment")).toEqual(["Backup current code"]);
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
    expect(within(form).getByLabelText("Notes")).not.toHaveAttribute("aria-invalid");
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
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));

    const group = screen.getByRole("group", { name: `Actions for ${backup.title}` });
    const remove = within(group).getByRole("button", { name: "Remove step" });
    expect(remove).toHaveClass("btn-danger-quiet", "btn-small");
    expect(
      screen.getByRole("form", { name: `Edit ${backup.title}` }),
    ).not.toContainElement(remove);
    await userEvent.click(remove);

    expect(
      within(group).getByText(`Remove "${backup.title}" from the template?`),
    ).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    await userEvent.click(within(group).getByRole("button", { name: "Keep" }));
    expect(within(group).getByRole("button", { name: "Remove step" })).toHaveFocus();

    await userEvent.click(within(group).getByRole("button", { name: "Remove step" }));
    await userEvent.click(within(group).getByRole("button", { name: "Remove" }));

    expect(await screen.findByText(`"${backup.title}" was removed.`)).toBeInTheDocument();
    expect(deleted).toBe("1");
    await waitFor(() => expect(titlesIn("Pre-deployment")).toEqual([tag.title]));
  });

  it("holds removal while the form is dirty", async () => {
    serve([backup]);
    renderWithProviders(<TemplatePage />);
    const row = (await screen.findByRole("heading", { name: backup.title })).closest(
      "li",
    )!;
    await userEvent.click(within(row).getByRole("button", { name: "Edit" }));
    await userEvent.type(screen.getByLabelText("Title"), " now");
    const remove = screen.getByRole("button", { name: "Remove step" });
    expect(remove).toHaveAttribute("aria-disabled", "true");
    expect(remove).toHaveAccessibleDescription("Save or cancel your changes first.");
    await userEvent.click(remove);
    expect(screen.queryByText(/from the template\?$/)).toBeNull();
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
