import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { CreateDestinations, type DestinationErrors } from "./CreateDestinations";

const options = [
  { id: "d-au", name: "Australia", code: "AU" },
  { id: "d-eu", name: "Europe", code: "EU" },
];

function Harness({
  errorsFor = () => ({}),
  onDateChange = () => {},
}: {
  errorsFor?: (id: string) => DestinationErrors;
  onDateChange?: (id: string, value: string) => void;
}) {
  const [ticked, setTicked] = useState<string[]>([]);
  const [dates, setDates] = useState<Record<string, string>>({});
  return (
    <div role="group" aria-label="Destinations">
      <CreateDestinations
        options={options}
        ticked={ticked}
        dates={dates}
        onTickedChange={setTicked}
        onDateChange={(id, value) => {
          setDates((d) => ({ ...d, [id]: value }));
          onDateChange(id, value);
        }}
        errorsFor={errorsFor}
      />
    </div>
  );
}

const row = (label: string) =>
  screen.getByRole("checkbox", { name: label }).closest("li")!;

describe("CreateDestinations", () => {
  it("shows a planned date only while a destination is ticked", async () => {
    const onDateChange = vi.fn();
    render(<Harness onDateChange={onDateChange} />);
    expect(screen.queryByLabelText(/^Planned date/)).toBeNull();

    await userEvent.click(screen.getByRole("checkbox", { name: "Europe (EU)" }));
    const date = within(row("Europe (EU)")).getByLabelText("Planned date for Europe");
    expect(within(row("Australia (AU)")).queryByLabelText(/^Planned date/)).toBeNull();
    await userEvent.type(date, "2026-12-09");
    expect(onDateChange).toHaveBeenLastCalledWith("d-eu", "2026-12-09");

    await userEvent.click(screen.getByRole("checkbox", { name: "Europe (EU)" }));
    expect(screen.queryByLabelText(/^Planned date/)).toBeNull();
    await userEvent.click(screen.getByRole("checkbox", { name: "Europe (EU)" }));
    expect(screen.getByLabelText("Planned date for Europe")).toHaveValue("2026-12-09");
  });

  it("puts each error on its own row", async () => {
    render(
      <Harness
        errorsFor={(id) =>
          id === "d-eu"
            ? {
                destination: "Europe is already in this release.",
                plannedOn: "Enter a full date.",
              }
            : {}
        }
      />,
    );
    await userEvent.click(screen.getByRole("checkbox", { name: "Europe (EU)" }));
    const box = screen.getByRole("checkbox", { name: "Europe (EU)" });
    expect(box).toHaveAttribute("aria-invalid", "true");
    expect(box).toHaveAccessibleDescription("Europe is already in this release.");
    const date = screen.getByLabelText("Planned date for Europe");
    expect(date).toHaveAttribute("aria-invalid", "true");
    expect(date).toHaveAccessibleDescription("Enter a full date.");
    expect(within(row("Australia (AU)")).getByRole("checkbox")).not.toHaveAttribute(
      "aria-invalid",
    );
  });
});
