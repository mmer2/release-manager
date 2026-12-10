import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StatusPill } from "./StatusPill";

describe("StatusPill", () => {
  it("shows the word in a pill carrying its tone", () => {
    render(<StatusPill tone="success">Completed</StatusPill>);
    const pill = screen.getByText("Completed");
    expect(pill).toHaveClass("status-pill");
    expect(pill).toHaveAttribute("data-tone", "success");
  });

  it("keeps a caller's class beside its own", () => {
    render(
      <StatusPill tone="current" className="release-status">
        In progress
      </StatusPill>,
    );
    const pill = screen.getByText("In progress");
    expect(pill).toHaveClass("status-pill", "release-status");
    expect(pill).toHaveAttribute("data-tone", "current");
  });
});
