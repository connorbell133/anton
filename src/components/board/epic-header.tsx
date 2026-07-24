"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronDownIcon, GitPullRequestIcon } from "lucide-react";

import type { Epic } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { BlockedChip, MetaChip, PrLink, StagePill } from "@/components/atoms";
import { ClaimControl } from "@/components/board/claim-control";
import {
  epicFilterQueryString,
  epicRailDotClass,
  prLabel,
  ticketProgress,
} from "@/components/board/board-utils";
import { TypeIcon } from "@/components/board/type-language";

/**
 * The epic surface, demoted from a column card to a header menu (R9–R12). Epics remain the unit of
 * approval and execution — a feature card in the columns below is a *view* of work, never a run
 * target — so everything epic-level lives here: progress, ready/blocked state, Approve, claim +
 * take-over, the PR link, and the multi-select that filters the board to a subset of epics.
 *
 * The list is a plain `<details>` rather than a JS popover: every row (and so every action) is in
 * the DOM whether or not the menu is open, which keeps it keyboard-reachable and server-renderable
 * with no open/close state to own.
 */
export function EpicHeader({
  slug,
  epics,
  featureCount,
  filter,
  budgetAware = false,
}: {
  slug: string;
  /** Every epic on the board, in column order — the same order that assigns rail colours. */
  epics: Epic[];
  /** Total feature cards on the board (across all epics), for the summary line. */
  featureCount: number;
  /** Currently selected epic ids; empty is the all-epics default. */
  filter: string[];
  /** Project budget-aware flag (anton-y2ue): gates the Approve/Queue split on each row. */
  budgetAware?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();

  // Filter state lives in the URL (mirroring the tickets page), so a filtered board is shareable
  // and survives a refresh. `scroll: false` keeps the columns where they are on every toggle.
  const applyFilter = useCallback(
    (next: string[]) => {
      router.push(`${pathname}${epicFilterQueryString(next)}`, { scroll: false });
    },
    [pathname, router],
  );

  // An empty filter is the all-epics default, so every box reads as checked and a toggle narrows
  // from "everything" rather than starting from nothing. Narrowing back to every epic collapses to
  // the empty filter again — same board, and only the empty form also keeps standalone work
  // (which belongs to no epic) on screen, so the URL must not linger on an equivalent-looking
  // explicit list.
  const selected = new Set(filter);
  const isChecked = (epicId: string) => filter.length === 0 || selected.has(epicId);
  function toggleEpic(epicId: string) {
    const next = new Set(filter.length === 0 ? epics.map((epic) => epic.id) : filter);
    if (next.has(epicId)) next.delete(epicId);
    else next.add(epicId);
    applyFilter(next.size === epics.length ? [] : [...next]);
  }

  const needingApproval = epics.filter(
    (epic) => epic.stage === "backlog" && !epic.approved && epic.ready,
  ).length;
  const filterLabel =
    filter.length === 0
      ? "All epics"
      : filter.length === 1
        ? "1 epic"
        : `${filter.length} epics`;

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 pb-2">
      <details className="group/epics relative">
        <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs text-foreground transition-colors hover:border-ring/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
          <TypeIcon type="epic" />
          <span className="font-medium">{filterLabel}</span>
          <ChevronDownIcon
            className="size-3.5 text-subtle transition-transform group-open/epics:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <div className="absolute top-full left-0 z-20 mt-1.5 flex max-h-[60vh] w-[min(30rem,calc(100vw-3rem))] flex-col gap-1 overflow-y-auto rounded-xl border border-border bg-popover p-1.5 shadow-lg">
          {epics.length === 0 ? (
            <p className="px-2 py-3 text-center text-xs text-subtle">No epics yet</p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 px-1.5 py-1">
                <span className="text-[10px] font-medium tracking-wide text-subtle uppercase">
                  Filter board
                </span>
                {filter.length > 0 && (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => applyFilter([])}
                    className="text-subtle"
                  >
                    Show all
                  </Button>
                )}
              </div>
              {epics.map((epic, index) => (
                <EpicRow
                  key={epic.id}
                  slug={slug}
                  epic={epic}
                  railColorIndex={index}
                  checked={isChecked(epic.id)}
                  onToggle={() => toggleEpic(epic.id)}
                  budgetAware={budgetAware}
                />
              ))}
            </>
          )}
        </div>
      </details>

      {/* R12 — what the board is showing, in one line. */}
      <p className="text-xs text-muted-foreground">
        <span className="font-mono text-foreground/85">{epics.length}</span>{" "}
        {epics.length === 1 ? "epic" : "epics"}
        <span className="px-1.5 text-subtle">·</span>
        <span className="font-mono text-foreground/85">{featureCount}</span>{" "}
        {featureCount === 1 ? "feature" : "features"}
        <span className="px-1.5 text-subtle">·</span>
        <span className={cn("font-mono", needingApproval > 0 ? "text-foreground/85" : "text-subtle")}>
          {needingApproval}
        </span>{" "}
        <span className={needingApproval > 0 ? undefined : "text-subtle"}>needing approval</span>
      </p>
    </div>
  );
}

function EpicRow({
  slug,
  epic,
  railColorIndex,
  checked,
  onToggle,
  budgetAware,
}: {
  slug: string;
  epic: Epic;
  railColorIndex: number;
  checked: boolean;
  onToggle: () => void;
  budgetAware: boolean;
}) {
  // Optimistic override only — the source of truth is `epic.approved`, which a later board poll
  // refreshes. Deriving from the prop (rather than seeding local state once) keeps the controls in
  // sync when another operator approves the same epic between polls; the flag just locks it
  // immediately on our own click and reverts on failure.
  const [optimisticApproved, setOptimisticApproved] = useState(false);
  const [approving, setApproving] = useState(false);
  const approved = epic.approved || optimisticApproved;

  async function handleApprove(immediate = true) {
    // `immediate` is the run-directly choice (anton-y2ue): true → run now (bypass budget pacing),
    // false → queue for optimal usage. Defaults true so the single (non-budget-aware) button runs now.
    setApproving(true);
    setOptimisticApproved(true);
    try {
      const res = await fetch(`/api/projects/${slug}/epics/${epic.id}/approve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ immediate }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `Approve failed (${res.status})`);
      }
      toast.success(
        immediate ? `Approved & running "${epic.title}"` : `Queued "${epic.title}" for optimal usage`,
      );
    } catch (err) {
      setOptimisticApproved(false);
      toast.error(err instanceof Error ? err.message : "Failed to approve epic");
    } finally {
      setApproving(false);
    }
  }

  // Gate approval on readiness, not just stage: approving enqueues execute-epic immediately, so a
  // blocked epic (open blockers) must not be startable before its blocker completes (mirrors the
  // approve route, which rejects a not-ready epic).
  const showApprove = epic.stage === "backlog" && !approved && epic.ready;
  const { done, total, pct } = ticketProgress(epic);

  return (
    <div className="flex flex-col gap-1.5 rounded-lg px-1.5 py-1.5 transition-colors hover:bg-secondary/60">
      <div className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={checked}
          onChange={onToggle}
          aria-label={`Show "${epic.title}" on the board`}
          className="size-3.5 shrink-0 accent-primary"
        />
        <span
          className={cn("size-2 shrink-0 rounded-full", epicRailDotClass(railColorIndex))}
          aria-hidden="true"
        />
        <Link
          href={`/projects/${slug}/epics/${epic.id}`}
          className="min-w-0 flex-1 truncate text-xs font-medium text-foreground transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          title={epic.title}
        >
          {epic.title}
        </Link>
        <span className="shrink-0 font-mono text-[10px] text-subtle" title="Tickets done / total">
          {done} / {total}
          {total > 0 && <span className="pl-1 text-stage-done">{pct}%</span>}
        </span>
        <StagePill stage={epic.stage} className="shrink-0 px-2 py-0.5 text-[10px]" />
      </div>

      <div className="flex flex-wrap items-center gap-1.5 pl-[1.4rem]">
        {!epic.ready && <BlockedChip blockedBy={epic.blockedBy} />}
        {epic.prRef && (
          <PrLink href={epic.prUrl}>
            <MetaChip tone={epic.stage === "done" && !epic.abandoned ? "done" : "pr"}>
              <GitPullRequestIcon className="size-2.5" aria-hidden="true" />
              {prLabel(epic.prRef)}
            </MetaChip>
          </PrLink>
        )}
        <ClaimControl
          slug={slug}
          itemId={epic.id}
          owner={epic.assignee}
          readOnly={approved}
          canTakeOver={epic.stage === "backlog"}
        />
        {showApprove &&
          (budgetAware ? (
            // Budget-aware: let the operator run now or hand the run to the governor's pace-line.
            <span className="ml-auto flex items-center gap-1">
              <Button
                size="xs"
                variant="outline"
                onClick={() => handleApprove(false)}
                disabled={approving}
                title="Queue this run for the budget governor to pace against the weekly plan"
              >
                Queue
              </Button>
              <Button
                size="xs"
                onClick={() => handleApprove(true)}
                disabled={approving}
                title="Approve and run now, bypassing budget pacing (the session limit still applies)"
              >
                {approving ? "…" : "Approve"}
              </Button>
            </span>
          ) : (
            <Button size="xs" onClick={() => handleApprove()} disabled={approving} className="ml-auto">
              {approving ? "Approving…" : "Approve"}
            </Button>
          ))}
      </div>
    </div>
  );
}
