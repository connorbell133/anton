"use client";

import { useDraggable } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { GripVerticalIcon } from "lucide-react";

import type { Stage } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { BoardCard } from "@/components/board/board-utils";
import { FeatureCard } from "@/components/board/feature-card";

/**
 * The thin drag wrapper around a feature card. A card whose parent epic is mid-run is drag-LOCKED
 * (R14): execute-epic is writing `stage:*` labels on that epic's children while it runs, so a human
 * drag would race the runner. The draggable is disabled and the grip handle is withheld rather than
 * left inert, so the card reads as "not yours to move right now" instead of broken. The board's
 * drop handler re-checks the same flag off the drag payload.
 */
export function DraggableFeatureCard({
  slug,
  card,
  budgetAware = false,
  onOpenTicket,
}: {
  slug: string;
  card: BoardCard;
  /** Project budget-aware flag (anton-y2ue): forwarded to the card for the Approve/Queue split. */
  budgetAware?: boolean;
  onOpenTicket?: (ticketId: string) => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, isDragging } =
    useDraggable({
      id: card.id,
      disabled: card.dragLocked,
      data: { stage: card.stage satisfies Stage, dragLocked: card.dragLocked },
    });

  const style = transform ? { transform: CSS.Translate.toString(transform) } : undefined;

  return (
    <div ref={setNodeRef} style={style} className={cn("group relative", isDragging && "opacity-40")}>
      {!card.dragLocked && (
        <button
          ref={setActivatorNodeRef}
          type="button"
          {...attributes}
          {...listeners}
          aria-label={`Reorder "${card.title}"`}
          style={{ touchAction: "none" }}
          className="absolute top-2 right-2 z-10 flex size-6 cursor-grab items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 active:cursor-grabbing group-hover:opacity-100"
        >
          <GripVerticalIcon className="size-3.5" aria-hidden="true" />
        </button>
      )}
      <FeatureCard slug={slug} card={card} budgetAware={budgetAware} onOpen={onOpenTicket} />
    </div>
  );
}
