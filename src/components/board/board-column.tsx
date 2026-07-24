"use client";

import { useState } from "react";
import { useDroppable } from "@dnd-kit/core";

import type { Stage } from "@/lib/types";
import { cn } from "@/lib/utils";
import { STAGE_ACCENT_DOT, STAGE_LABELS, type BoardCard } from "@/components/board/board-utils";
import { DraggableFeatureCard } from "@/components/board/draggable-feature-card";

/**
 * How many done cards render before the "+N more" cap (R8). A long-running project accumulates
 * closed children indefinitely; six keeps the recently-shipped work visible without letting the
 * column grow without bound. The other columns are bounded by the work actually in flight, so only
 * `done` is capped.
 */
export const DONE_CAP = 6;

export function BoardColumn({
  stage,
  cards,
  slug,
  budgetAware = false,
  onOpenTicket,
}: {
  stage: Stage;
  /** The cards in this stage, already filtered and sorted by the board. */
  cards: BoardCard[];
  slug: string;
  /** Project budget-aware flag (anton-y2ue): forwarded to cards to gate the Approve/Queue split. */
  budgetAware?: boolean;
  /** Open a card's detail dialog (hoisted to the board so one dialog serves all). */
  onOpenTicket?: (ticketId: string) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: stage });
  const [expanded, setExpanded] = useState(false);

  const capped = stage === "done" && !expanded && cards.length > DONE_CAP;
  const visible = capped ? cards.slice(0, DONE_CAP) : cards;
  const overflow = cards.length - DONE_CAP;

  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-3">
      <div className="flex shrink-0 items-center gap-2 px-0.5">
        <span
          className={cn(
            "size-2.5 rounded-full",
            STAGE_ACCENT_DOT[stage],
            stage === "implementing" && "anton-pulse",
          )}
          aria-hidden="true"
        />
        <h2 className="text-[13px] font-semibold text-foreground">{STAGE_LABELS[stage]}</h2>
        <span className="ml-auto rounded-full bg-card px-2 py-0.5 font-mono text-[11px] text-subtle">
          {cards.length}
        </span>
      </div>

      <div
        ref={setNodeRef}
        className={cn(
          "flex min-h-40 flex-1 flex-col gap-3 overflow-y-auto rounded-xl border border-transparent p-0.5 transition-colors",
          isOver && "border-primary/40 bg-primary/5",
        )}
      >
        {cards.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border px-3 py-10 text-center">
            <span
              className="flex size-11 items-center justify-center rounded-xl border border-dashed border-border"
              aria-hidden="true"
            >
              <span className={cn("size-2 rounded-full", STAGE_ACCENT_DOT[stage])} />
            </span>
            <p className="text-xs text-subtle">No {STAGE_LABELS[stage].toLowerCase()} work</p>
          </div>
        ) : (
          <>
            {visible.map((card) => (
              <DraggableFeatureCard
                key={card.id}
                slug={slug}
                card={card}
                budgetAware={budgetAware}
                onOpenTicket={onOpenTicket}
              />
            ))}
            {stage === "done" && overflow > 0 && (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="self-start rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                {expanded ? "Show less" : `+${overflow} more`}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
