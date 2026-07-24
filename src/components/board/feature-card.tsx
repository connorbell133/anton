"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { GitPullRequestIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { AbandonedChip, BlockedChip, MetaChip, PrLink, RiskChip, SnoozedChip } from "@/components/atoms";
import { SnoozeButton } from "@/components/ticket/snooze-button";
import { ClaimControl } from "@/components/board/claim-control";
import {
  TYPE_RAIL,
  TYPE_TEXT,
  agentDotClass,
  epicRailClass,
  epicRailDotClass,
  prLabel,
  type BoardCard,
} from "@/components/board/board-utils";
import { TypeBadge, TypeIcon } from "@/components/board/type-language";

/**
 * The one card the feature-first board renders, for every `BoardCard` kind:
 *
 *  - `feature`     — a child task/bug sitting in its own stage column, tied back to its epic by a
 *                    coloured rail and a title link. Never a run target, so no Approve, no delete.
 *  - `standalone`  — a parentless task/bug (an epic-of-one). Rail-less, and a run target, so it
 *                    carries Approve & run exactly as the retired standalone chip did.
 *  - `epic-empty`  — an epic with no children yet. Carries the epic rail and Approve.
 *
 * The Approve affordance is gated on `card.runTarget`, which mirrors `beads.isRunTarget` — the same
 * predicate the approve route and execute-epic gate on — so the card can never offer an action the
 * route would 422. Everything an epic-level surface owns (delete, per-epic claim) lives in the epic
 * header now, not here.
 */
export function FeatureCard({
  slug,
  card,
  budgetAware = false,
  overlay = false,
  onOpen,
}: {
  slug: string;
  card: BoardCard;
  /**
   * Project budget-aware flag (anton-y2ue): on → the backlog action splits into "Approve"
   * (immediate) and "Queue" (paced for optimal usage); off → a single "Approve & run" button.
   */
  budgetAware?: boolean;
  /** Drag-overlay render: no navigation/interaction, just the visual. */
  overlay?: boolean;
  /** Open this card's detail dialog. Ignored for `epic-empty`, which deep-links to its epic page. */
  onOpen?: (ticketId: string) => void;
}) {
  // Optimistic override only — the source of truth is `card.approved`, which a later board poll
  // refreshes. Deriving from the prop (rather than seeding local state once) keeps the button in
  // sync when another operator approves the same item between polls; the flag just hides it
  // immediately on our own click and reverts on failure.
  const [optimisticApproved, setOptimisticApproved] = useState(false);
  const [running, setRunning] = useState(false);
  const approved = card.approved || optimisticApproved;

  // Snooze is two-way, so an optimistic override can't be a one-way flag like `approved`: hold the
  // clicked value until the board's own poll reports it, then drop back to the server truth (which
  // keeps another operator's un-snooze from being masked by our stale override). Reconciled during
  // render — the props-changed reset pattern, not an effect.
  const [optimisticDeferred, setOptimisticDeferred] = useState<boolean | null>(null);
  if (optimisticDeferred !== null && optimisticDeferred === card.deferred) {
    setOptimisticDeferred(null);
  }
  const deferred = optimisticDeferred ?? card.deferred;

  async function handleApproveRun(immediate = true) {
    // `immediate` is the run-directly choice (anton-y2ue): true → run now (bypass budget pacing),
    // false → queue for optimal usage. Defaults true so the single (non-budget-aware) button runs now.
    setRunning(true);
    setOptimisticApproved(true);
    try {
      const res = await fetch(`/api/projects/${slug}/epics/${card.id}/approve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ immediate }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `Approve failed (${res.status})`);
      }
      toast.success(
        immediate ? `Approved & running "${card.title}"` : `Queued "${card.title}" for optimal usage`,
      );
    } catch (err) {
      setOptimisticApproved(false);
      toast.error(err instanceof Error ? err.message : "Failed to approve run");
    } finally {
      setRunning(false);
    }
  }

  // Gate on run-target-ness first (a child feature's approve would 422), then on readiness rather
  // than stage alone: the approve route rejects a still-blocked target with 409. A snoozed item
  // hides it too — the snooze exists to keep this off the runtime's plate.
  const showApproveRun =
    card.runTarget && card.stage === "backlog" && !approved && card.ready && !deferred && !overlay;
  // Claims live on the run target, never on a child: the claim route 422s a non-run-target id.
  const showClaim = card.runTarget && card.stage === "backlog" && !overlay;
  // Snooze is per-ticket (`bd defer`), so it works for a child feature too — but an epic has no
  // deferred state, so it is offered on ticket-backed cards only.
  const showSnooze = card.kind !== "epic-empty" && card.stage === "backlog" && !overlay;
  const showActions = showApproveRun || showClaim || showSnooze;

  // A feature/epic card carries its epic's hue; a standalone one has no epic, so it falls back to
  // the work-type rail the retired chip used.
  const rail = card.railColorIndex !== undefined ? epicRailClass(card.railColorIndex) : TYPE_RAIL[card.type];
  const blocked = !card.ready;
  // An epic-empty card stands in for the epic itself, so its body links to the epic page the way the
  // retired epic card did; every other kind opens the shared ticket dialog in place.
  const epicHref = `/projects/${slug}/epics/${card.epicId ?? card.id}`;
  const interactive = !overlay;

  return (
    <div
      data-card-id={card.id}
      data-card-kind={card.kind}
      className={cn(
        "relative flex flex-col gap-2 rounded-[10px] border border-border bg-card/70 p-2.5 text-card-foreground transition-colors",
        interactive && "hover:border-ring/40",
        overlay && "rotate-1 shadow-lg ring-1 ring-ring/30",
        rail,
        // Dimmed like a blocked card: the runtime won't pick this up as it stands.
        (blocked || deferred || card.abandoned) && "opacity-60",
      )}
    >
      {/* Full-bleed trigger. Interactive controls below sit above it (z-[1] + pointer-events-auto)
          so PR links, copy, the epic link and Approve & run still work — the overlay-link pattern
          the board has used since the epic card, keeping the card one valid interactive target. */}
      {interactive &&
        (card.kind === "epic-empty" ? (
          <Link
            href={epicHref}
            className="absolute inset-0 z-0 rounded-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <span className="sr-only">Open epic {card.title}</span>
          </Link>
        ) : onOpen ? (
          <button
            type="button"
            onClick={() => onOpen(card.id)}
            aria-label={`Open ${card.type} "${card.title}"`}
            className="absolute inset-0 z-0 rounded-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          />
        ) : null)}

      <div className={cn("relative z-[1] flex items-start gap-1.5", interactive && "pointer-events-none")}>
        <TypeIcon type={card.type} className="mt-px" />
        {card.unread && (
          <span
            className={cn("mt-1 size-1.5 shrink-0 rounded-full", TYPE_TEXT[card.type], "bg-current")}
            title="Unread — a self-filed bug awaiting triage"
            aria-label="Unread"
          />
        )}
        <h4
          className={cn(
            "min-w-0 flex-1 truncate text-[12.5px] leading-snug font-medium",
            card.abandoned && "text-subtle line-through decoration-border",
          )}
          title={card.title}
        >
          {card.title}
        </h4>
        {card.prRef && (
          <PrLink href={card.prUrl} className={card.prUrl ? "pointer-events-auto" : undefined}>
            {/* An abandoned card is closed (stage `done`) but nothing merged — never green-tint its PR. */}
            <MetaChip tone={card.stage === "done" && !card.abandoned ? "done" : "pr"}>
              <GitPullRequestIcon className="size-2.5" aria-hidden="true" />
              {prLabel(card.prRef)}
            </MetaChip>
          </PrLink>
        )}
        {card.stage === "implementing" && !card.prRef && (
          <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-stage-implementing">
            <span className="size-1.5 rounded-full bg-stage-implementing anton-pulse" aria-hidden="true" />
            working
          </span>
        )}
      </div>

      {/* The epic rail's caption: which epic this feature belongs to, and a way into it. A
          standalone card has no epic; an epic-empty card IS the epic, so neither shows a link. */}
      {card.kind === "feature" && card.epicId && (
        <div className={cn("relative z-[1] flex items-center gap-1.5", interactive && "pointer-events-none")}>
          <span
            className={cn("size-1.5 shrink-0 rounded-full", epicRailDotClass(card.railColorIndex))}
            aria-hidden="true"
          />
          {interactive ? (
            <Link
              href={epicHref}
              className="pointer-events-auto min-w-0 truncate text-[10.5px] text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              title={`Open epic ${card.epicTitle}`}
            >
              {card.epicTitle}
            </Link>
          ) : (
            <span className="min-w-0 truncate text-[10.5px] text-muted-foreground">{card.epicTitle}</span>
          )}
        </div>
      )}

      <div
        className={cn(
          "relative z-[1] flex flex-wrap items-center gap-1.5",
          interactive && "pointer-events-none",
        )}
      >
        <TypeBadge type={card.type} />
        <CopyButton value={card.id} label="ticket id" className="pointer-events-auto font-mono text-[10px]">
          {card.id}
        </CopyButton>
        {card.agent && <MetaChip dotClass={agentDotClass(card.agent)}>{card.agent}</MetaChip>}
        {card.risk && <RiskChip risk={card.risk} />}
        {card.size && <MetaChip>size:{card.size}</MetaChip>}
        {card.stage === "backlog" && <BlockedChip blockedBy={card.blockedBy} />}
        {card.abandoned && <AbandonedChip />}
        {deferred && <SnoozedChip />}
      </div>

      {showActions && (
        <div className={cn("relative z-[1] flex flex-col gap-2", interactive && "pointer-events-none")}>
          {/* Claim sits on its own line, above the action row. */}
          {showClaim && (
            <ClaimControl
              slug={slug}
              itemId={card.id}
              owner={card.assignee}
              readOnly={approved}
              canTakeOver={card.stage === "backlog"}
            />
          )}
          {/* Queue · Approve · Snooze share one line (anton-tc6y); snooze is pushed to the right. */}
          <div className="flex items-center gap-1">
            {showApproveRun &&
              (budgetAware ? (
                // Budget-aware: run now or hand the run to the governor's pace-line.
                <span className="pointer-events-auto flex items-center gap-1">
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => handleApproveRun(false)}
                    disabled={running}
                    title="Queue this run for the budget governor to pace against the weekly plan"
                  >
                    Queue
                  </Button>
                  <Button
                    size="xs"
                    onClick={() => handleApproveRun(true)}
                    disabled={running}
                    title="Approve and run now, bypassing budget pacing (the session limit still applies)"
                  >
                    {running ? "…" : "Approve"}
                  </Button>
                </span>
              ) : (
                <Button
                  size="xs"
                  onClick={() => handleApproveRun()}
                  disabled={running}
                  className="pointer-events-auto"
                >
                  {running ? "Starting…" : "Approve & run"}
                </Button>
              ))}
            {showSnooze && (
              <SnoozeButton
                slug={slug}
                ticketId={card.id}
                deferred={deferred}
                size="icon-xs"
                iconOnly
                className="pointer-events-auto ml-auto shrink-0"
                onChanged={(detail) => setOptimisticDeferred(detail.deferred)}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
