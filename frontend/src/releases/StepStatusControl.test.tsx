import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { components } from "../api/schema";
import { formatStepStamp, formatStepTime } from "../app/format";
import {
  StepStamp,
  StepStatusLine,
  StepStatusPill,
  stepActions,
  undoTarget,
} from "./StepStatusControl";

type Step = components["schemas"]["RunbookStepOut"];

const sam = { id: "p-sam", display_name: "Sam Ops" };
const T0 = "2026-12-05T21:30:00Z";
const T1 = "2026-12-05T21:42:00Z";

function step(extra: Partial<Step> = {}): Step {
  return {
    id: "s-1",
    phase: "deployment",
    title: "Flush CDN cache",
    instructions_md: "",
    notes_md: "",
    pipeline_url: "",
    source: "template",
    component: null,
    added_by: sam,
    row_version: 1,
    status: "not_started",
    status_reason: null,
    started: null,
    completed: null,
    last_failed: null,
    last_failure_reason: null,
    notes_updated: null,
    has_started: false,
    ...extra,
  };
}

describe("undoTarget", () => {
  it("takes a finished step back to in progress only if it was started first", () => {
    const started = { at: T0, by: sam };
    const finished = { at: T1, by: sam };
    expect(undoTarget(step({ status: "done", started, completed: finished }))).toBe(
      "in_progress",
    );
    expect(undoTarget(step({ status: "skipped", started, completed: finished }))).toBe(
      "in_progress",
    );
    expect(
      undoTarget(step({ status: "done", started: finished, completed: finished })),
    ).toBe("not_started");
    expect(undoTarget(step({ status: "done", completed: finished }))).toBe("not_started");
  });

  it("takes an in-progress step back to the start", () => {
    expect(
      undoTarget(step({ status: "in_progress", started: { at: T0, by: sam } })),
    ).toBe("not_started");
  });

  it("offers nothing the server would refuse", () => {
    expect(undoTarget(step())).toBeNull();
    // failed → not_started is not an allowed transition; Retry is the way back.
    expect(undoTarget(step({ status: "failed" }))).toBeNull();
  });
});

describe("stepActions", () => {
  it("gives each status one primary and the rest in More", () => {
    expect(stepActions(step())).toEqual({
      quick: ["in_progress", "done"],
      more: ["skipped", "failed"],
    });
    expect(stepActions(step({ status: "in_progress" }))).toEqual({
      quick: ["done"],
      more: ["skipped", "failed"],
    });
    expect(stepActions(step({ status: "failed" }))).toEqual({
      quick: ["in_progress", "done"],
      more: ["skipped"],
    });
    expect(stepActions(step({ status: "done" }))).toEqual({
      quick: [],
      more: ["failed"],
    });
    expect(stepActions(step({ status: "skipped" }))).toEqual({
      quick: [],
      more: ["failed"],
    });
  });
});

describe("StepStatusLine", () => {
  it("says the status in words with who and when", () => {
    const { rerender, container } = render(<StepStatusLine step={step()} />);
    expect(container).toHaveTextContent(/^Not started —$/);
    // The dash is for the eye; assistive tech hears "Not started" alone.
    expect(container.querySelector(".step-status-none")).toHaveAttribute(
      "aria-hidden",
      "true",
    );

    rerender(
      <StepStatusLine
        step={step({ status: "in_progress", started: { at: T0, by: sam } })}
      />,
    );
    expect(container).toHaveTextContent(`In progress ${formatStepStamp(T0)} · Sam Ops`);

    rerender(
      <StepStatusLine
        step={step({
          status: "skipped",
          status_reason: "Not needed",
          started: { at: T0, by: sam },
          completed: { at: T1, by: sam },
        })}
      />,
    );
    expect(container).toHaveTextContent(`Skipped ${formatStepStamp(T1)} · Sam Ops`);
    expect(screen.getByText("Not needed")).toBeInTheDocument();
  });

  it("names the failure and remembers it once resolved", () => {
    const failed = { at: T0, by: sam };
    const { rerender, container } = render(
      <StepStatusLine
        step={step({
          status: "failed",
          status_reason: "403 from API",
          started: failed,
          last_failed: failed,
          last_failure_reason: "403 from API",
        })}
      />,
    );
    expect(container).toHaveTextContent(`Failed ${formatStepStamp(T0)} · Sam Ops`);
    expect(container).toHaveTextContent("403 from API");
    expect(container).not.toHaveTextContent("resolved");

    rerender(
      <StepStatusLine
        step={step({
          status: "done",
          started: failed,
          completed: { at: T1, by: sam },
          last_failed: failed,
          last_failure_reason: "403 from API",
        })}
      />,
    );
    expect(container).toHaveTextContent(
      `Done ${formatStepStamp(T1)} · Sam Ops · failed earlier, resolved`,
    );
  });
});

describe("StepStatusPill", () => {
  const statuses: [Step["status"], string, Partial<Step>][] = [
    ["not_started", "Not started", {}],
    ["in_progress", "In progress", { started: { at: T0, by: sam } }],
    [
      "done",
      "Done",
      { started: { at: T0, by: sam }, completed: { at: T1, by: sam }, has_started: true },
    ],
    [
      "skipped",
      "Skipped",
      { status_reason: "Not needed", completed: { at: T1, by: sam }, has_started: true },
    ],
    [
      "failed",
      "Failed",
      {
        status_reason: "403 from API",
        started: { at: T0, by: sam },
        last_failed: { at: T1, by: sam },
        has_started: true,
      },
    ],
  ];

  it.each(statuses)("draws %s as the word %s in its tone", (status, word, extra) => {
    const s = step({ status, ...extra });
    const { container } = render(
      <>
        <StepStatusLine step={s} />
        <StepStatusPill status={s.status} />
      </>,
    );
    const pill = container.querySelector(".step-pill");
    expect(pill).toHaveTextContent(new RegExp(`^${word}$`));
    expect(pill).toHaveAttribute("data-status", status);
    // The line speaks the word for assistive tech, so the pill doesn't repeat it there.
    expect(pill).toHaveAttribute("aria-hidden", "true");

    // Under the title the word is spoken only: never drawn a second time.
    const line = container.querySelector(".step-status-line")!.cloneNode(true) as Element;
    const spoken = line.querySelector(".sr-only");
    expect(spoken).toHaveTextContent(word);
    spoken!.remove();
    expect(line.textContent).not.toContain(word);
  });
});

describe("the step stamp", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("names the day even for a step that changed today", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 10, 20));
    const today = new Date(2026, 11, 10, 18, 18).toISOString();
    const done = step({
      status: "done",
      started: { at: today, by: sam },
      completed: { at: today, by: sam },
    });
    const stamp = `${formatStepStamp(today)} · Sam Ops`;
    expect(stamp).not.toBe(`${formatStepTime(today)} · Sam Ops`);

    const line = render(<StepStatusLine step={done} />);
    expect(line.container).toHaveTextContent(`Done ${stamp}`);
    line.unmount();

    const column = render(<StepStamp step={done} />);
    expect(column.container).toHaveTextContent(stamp);
  });
});
