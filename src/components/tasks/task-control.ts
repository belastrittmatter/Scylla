import type * as React from "react";

/**
 * One rule for task cards and rows: the surface is the task (click opens it, drag moves it);
 * anything marked with `taskControl` is its own target. A control owns its click, never starts
 * a drag, and while it is hovered the surrounding surface stops looking hovered.
 */
const CONTROL_ATTR = "data-task-control";

export const taskControl = {
  [CONTROL_ATTR]: "",
  // Nearest draggable wins: cancelling here stops a press-and-drag on a control from moving the card.
  draggable: true,
  onDragStart: (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
  },
} as const;

/** True when the event started inside a control, so the surface must ignore it. */
export const fromTaskControl = (e: React.SyntheticEvent): boolean =>
  e.target instanceof Element && e.target.closest(`[${CONTROL_ATTR}]`) !== null;

/** Hover look for one control: a pill of its own, pointer cursor. */
export const controlHover =
  "cursor-pointer rounded-sm hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";
