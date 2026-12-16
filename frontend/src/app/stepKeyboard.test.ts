import { closestCenter, KeyboardCode, type ClientRect } from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { describe, expect, it } from "vitest";
import { stepKeyboardCoordinates } from "./SortableStep";

type Getter = typeof sortableKeyboardCoordinates;
type Args = Parameters<Getter>[1];

const rect = (top: number, height: number): ClientRect => ({
  top,
  height,
  bottom: top + height,
  left: 0,
  width: 600,
  right: 600,
});

/**
 * A short step below a much taller one, which is below a short one: the shape that made one
 * ArrowUp skip the tall step once instructions sat in their own block.
 */
function layout(spec: [string, number][], activeId: string) {
  const ids = spec.map(([id]) => id);
  let top = 0;
  const rects = new Map<string, ClientRect>();
  for (const [id, height] of spec) {
    rects.set(id, rect(top, height));
    top += height + 10;
  }
  const entries = ids.map((id, index) => ({
    id,
    key: id,
    disabled: false,
    node: { current: document.createElement("div") },
    rect: { current: rects.get(id)! },
    data: { current: { sortable: { containerId: "pre", index, items: ids } } },
  }));
  const droppableContainers = {
    getEnabled: () => entries,
    get: (id: string) => entries.find((e) => e.id === id),
  };
  const active = entries.find((e) => e.id === activeId)!;
  const context = {
    active: { id: activeId, data: active.data, rect: { current: {} } },
    collisionRect: rects.get(activeId)!,
    droppableRects: rects,
    droppableContainers,
    over: { id: activeId },
    scrollableAncestors: [],
  };
  return { rects, entries, droppableContainers, context };
}

/** Where the carried step lands after one key press, by the same collision rule the lists use. */
function landsOn(
  getter: Getter,
  code: string,
  spec: [string, number][] = UP,
  activeId = "notify",
) {
  const { rects, context, entries } = layout(spec, activeId);
  const start = rects.get(activeId)!;
  const event = new KeyboardEvent("keydown", { code });
  const next = getter(event, {
    active: activeId,
    currentCoordinates: { x: 0, y: start.top },
    context,
  } as unknown as Args);
  expect(next).toBeDefined();
  const moved = rect(next!.y, start.height);
  const [first] = closestCenter({
    active: context.active,
    collisionRect: moved,
    droppableRects: rects,
    droppableContainers: entries.filter((e) => e.id !== activeId),
    pointerCoordinates: null,
  } as unknown as Parameters<typeof closestCenter>[0]);
  return first?.id;
}

/** Short, much taller, short: carrying the last one up. */
const UP: [string, number][] = [
  ["backup", 120],
  ["tag", 260],
  ["notify", 50],
];
/** Short, much taller, short: carrying the first one down. */
const DOWN: [string, number][] = [
  ["notify", 50],
  ["tag", 260],
  ["backup", 120],
];

describe("stepKeyboardCoordinates", () => {
  it("dnd-kit's own getter skips a much taller step either way (the bug)", () => {
    expect(landsOn(sortableKeyboardCoordinates, KeyboardCode.Up)).toBe("backup");
    expect(landsOn(sortableKeyboardCoordinates, KeyboardCode.Down, DOWN)).toBe("backup");
  });

  it("moves exactly one step up past a much taller step", () => {
    expect(landsOn(stepKeyboardCoordinates, KeyboardCode.Up)).toBe("tag");
  });

  it("moves exactly one step down past a much taller step", () => {
    expect(landsOn(stepKeyboardCoordinates, KeyboardCode.Down, DOWN)).toBe("tag");
  });
});
