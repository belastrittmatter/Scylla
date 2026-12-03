"use client";

import * as React from "react";
import { ListTree, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusIcon } from "./task-status-icon";

/**
 * Sub-tasks for a task that does not exist yet: titles are collected here and
 * created (in this order) right after the parent is saved.
 */
export function TaskDrawerDraftSubTasks({
  titles,
  onChange,
  draft,
  onDraftChange,
}: {
  titles: string[];
  onChange: (titles: string[]) => void;
  /** Lifted so text typed but not yet added is still created on save. */
  draft: string;
  onDraftChange: (draft: string) => void;
}) {
  const headingId = React.useId();

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const title = draft.trim();
    if (!title) return;
    onChange([...titles, title]);
    onDraftChange("");
  };

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-2.5 border-t border-border pt-4"
    >
      <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
        <ListTree aria-hidden className="size-4 text-muted-foreground" />
        <h3 id={headingId}>Sub-tasks</h3>
        <span className="ml-auto text-xs font-normal text-muted-foreground">
          {titles.length > 0
            ? `${titles.length} created with this task`
            : "Optional"}
        </span>
      </div>

      {titles.length > 0 && (
        <ul className="-mx-2 flex flex-col">
          {titles.map((t, i) => (
            <li
              key={`${i}-${t}`}
              className="group/sub flex items-center gap-2.5 rounded-md px-2 py-1 hover:bg-muted/60"
            >
              <StatusIcon status="todo" />
              <span className="min-w-0 flex-1 truncate text-sm">{t}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove sub-task "${t}"`}
                onClick={() => onChange(titles.filter((_, j) => j !== i))}
                className="opacity-0 focus-visible:opacity-100 group-hover/sub:opacity-100"
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={add} className="relative">
        <Plus
          aria-hidden
          className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          value={draft}
          onChange={(e) => onDraftChange(e.target.value)}
          placeholder="Add sub-task, press Enter"
          aria-label="New sub-task title"
          maxLength={200}
          className="h-8 pl-8 text-sm"
        />
      </form>
    </section>
  );
}
