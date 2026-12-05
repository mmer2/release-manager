import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DestinationProgress, progressWords } from "./DestinationProgress";

const base = {
  id: "rd-eu",
  started_at: null,
  completed_at: null,
};

describe("DestinationProgress", () => {
  it("shows a dash until a step starts", () => {
    const progress = {
      ...base,
      status: "not_started" as const,
      done_count: 0,
      total_count: 20,
    };
    const { container } = render(<DestinationProgress code="EU" progress={progress} />);
    expect(container.querySelector('[aria-hidden="true"]')).toHaveTextContent("EU—");
    expect(screen.getByText("EU: not started")).toHaveClass("sr-only");
    expect(progressWords(progress)).toBe("not started");
  });

  it("counts done steps and marks attention and completion", () => {
    const attention = {
      ...base,
      status: "failed_attention" as const,
      done_count: 3,
      total_count: 20,
    };
    const { container, rerender } = render(
      <DestinationProgress code="US" progress={attention} />,
    );
    expect(container.querySelector('[aria-hidden="true"]')).toHaveTextContent("US3/20");
    expect(container.querySelector('[data-mark="failed_attention"]')).not.toBeNull();
    expect(screen.getByText("US: 3 of 20 done, a step failed")).toBeInTheDocument();

    const done = {
      ...base,
      status: "completed" as const,
      done_count: 18,
      total_count: 18,
    };
    rerender(<DestinationProgress code="EU" progress={done} />);
    expect(container.querySelector('[data-mark="completed"]')).not.toBeNull();
    expect(screen.getByText("EU: 18 of 18 done, all done")).toBeInTheDocument();
    expect(progressWords({ ...done, status: "in_progress", done_count: 9 })).toBe(
      "9 of 18 done",
    );
  });

  it("leaves the words to its container when that names it", () => {
    const progress = {
      ...base,
      status: "in_progress" as const,
      done_count: 1,
      total_count: 2,
    };
    const { container } = render(
      <DestinationProgress code="AU" progress={progress} words={false} />,
    );
    expect(container).toHaveTextContent(/^AU1\/2$/);
  });
});
