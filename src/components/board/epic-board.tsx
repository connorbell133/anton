"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { TriangleAlertIcon } from "lucide-react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  defaultKeyboardCoordinateGetter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { restrictToWindowEdges } from "@dnd-kit/modifiers";

import { STAGES, type Board, type MoveRequest, type Stage } from "@/lib/types";
import { FeatureCard } from "@/components/board/feature-card";
import { BoardColumn } from "@/components/board/board-column";
import { BoardSkeleton } from "@/components/board/board-skeleton";
import { EpicHeader } from "@/components/board/epic-header";
import {
  BOARD_SORT_LABELS,
  STAGE_LABELS,
  epicFilterFromSearchParams,
  epicsFromBoard,
  featureCountFromBoard,
  flattenBoard,
  moveCardBetweenColumns,
  sortCards,
  type BoardCard,
  type BoardSort,
} from "@/components/board/board-utils";
import { SyncStatusBadge } from "@/components/board/sync-status-badge";
import { Button } from "@/components/ui/button";
import { TicketDialog } from "@/components/ticket/ticket-dialog";

const BOARD_SORTS: BoardSort[] = ["default", "risk", "size"];

const sortSelectClassName =
  "h-8 rounded-lg border border-border bg-card px-2 text-xs text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/** Board freshness cadence — matches the sync engine's heartbeat so remote changes surface
 * within one beat + one poll (anton-live-sync R8). */
const BOARD_POLL_MS = 30_000;

/**
 * The feature-first board: one card per unit of work, in the column that unit is actually in, with
 * the epic demoted to a header menu that carries approval, claim and the epic filter. The wire
 * contract is unchanged — `flattenBoard` regroups the epic-grouped board the API already serves.
 *
 * Reads the epic filter from the URL, so it must be rendered inside a `<Suspense>` boundary.
 */
export function EpicBoard({
  slug,
  initialBoard,
  budgetAware = false,
}: {
  slug: string;
  initialBoard: Board | null;
  /** Project budget-aware flag (anton-y2ue): when on, cards offer Approve (immediate) vs Queue (paced). */
  budgetAware?: boolean;
}) {
  const [board, setBoard] = useState<Board | null>(initialBoard);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [sort, setSort] = useState<BoardSort>("default");
  // The card whose detail dialog is open. An epic-empty card deep-links to its own epic page
  // instead; every ticket-backed card reuses the shared TicketDialog inline.
  const [openTicketId, setOpenTicketId] = useState<string | null>(null);
  // Poll guard: a poll result landing mid-drag would clobber the drag interaction; the ref
  // mirrors activeId so the polling closure sees the live value.
  const draggingRef = useRef(false);
  const versionRef = useRef(initialBoard?.version);
  const loadingRef = useRef(false);
  const searchParams = useSearchParams();
  const epicFilter = useMemo(
    () => epicFilterFromSearchParams(new URLSearchParams(searchParams.toString())),
    [searchParams],
  );

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function load(force = false) {
      if (loadingRef.current) return;
      loadingRef.current = true;
      try {
        const version = versionRef.current;
        const suffix = !force && version !== undefined ? `?version=${encodeURIComponent(version)}` : "";
        const res = await fetch(`/api/projects/${slug}/board${suffix}`);
        if (res.status === 304) return;
        if (!res.ok) throw new Error(`Failed to load board (${res.status})`);
        const data = (await res.json()) as { board: Board };
        if (!cancelled && !draggingRef.current) {
          versionRef.current = data.board.version;
          setBoard(data.board);
          setError(null);
        }
      } catch (err) {
        // Only the initial load surfaces an error UI; a failed poll keeps the last good board.
        if (!cancelled) {
          setBoard((prev) => {
            if (prev === null) {
              setError(err instanceof Error ? err.message : "Failed to load board");
            }
            return prev;
          });
        }
      } finally {
        loadingRef.current = false;
      }
    }

    async function poll() {
      // Skip work while the tab is hidden or a card is being dragged; keep the loop alive.
      if (document.visibilityState === "visible" && !draggingRef.current) await load();
      if (!cancelled) timer = setTimeout(() => void poll(), BOARD_POLL_MS);
    }

    // Kick an immediate load when there's no board yet or a refresh was requested (retry, or a
    // ticket saved/deleted in the dialog); otherwise the first fetch rides the poll cadence. Poll
    // is always (re)scheduled so a manual refresh never silently ends live sync.
    if (initialBoard === null || attempt > 0) void load(true);
    timer = setTimeout(() => void poll(), BOARD_POLL_MS);
    const onVisible = () => {
      // Coming back to the tab refreshes immediately instead of waiting out the interval.
      if (document.visibilityState === "visible" && !cancelled) void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [slug, attempt, initialBoard]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: defaultKeyboardCoordinateGetter }),
  );

  // The regroup: epic-grouped board → per-stage feature cards. Pure and memoized, so polling keeps
  // operating on the raw `board` while the columns below are entirely derived.
  const baseColumns = useMemo(
    () => (board ? flattenBoard(board, epicFilter) : null),
    [board, epicFilter],
  );

  // Optimistic drag state, keyed on the board version it was derived from. A move can't be
  // expressed on `board` (a child's stage lives inside its epic), so the override sits alongside it
  // and is discarded during render the moment the server board moves past its base — the same
  // props-changed reconcile the claim/approve controls use, so a poll or the move's own
  // authoritative response always wins over a stale optimistic column set.
  const [optimistic, setOptimistic] = useState<{
    base: string;
    columns: Record<Stage, BoardCard[]>;
  } | null>(null);
  const liveOptimistic =
    optimistic && board && optimistic.base === board.version ? optimistic.columns : null;
  if (optimistic && !liveOptimistic) setOptimistic(null);

  const cardColumns = liveOptimistic ?? baseColumns;

  // Derived, sorted view over the card columns — each column is reordered for display per the
  // chosen sort while the drag/poll paths keep working on the unsorted derivation.
  const sortedColumns = useMemo(() => {
    if (!cardColumns) return null;
    return Object.fromEntries(
      STAGES.map((stage) => [stage, sortCards(cardColumns[stage] ?? [], sort)]),
    ) as Record<Stage, BoardCard[]>;
  }, [cardColumns, sort]);

  const activeCard = useMemo(() => {
    if (!cardColumns || !activeId) return null;
    for (const stage of STAGES) {
      const found = cardColumns[stage]?.find((card) => card.id === activeId);
      if (found) return found;
    }
    return null;
  }, [cardColumns, activeId]);

  const epics = useMemo(() => (board ? epicsFromBoard(board) : []), [board]);
  const featureCount = useMemo(() => (board ? featureCountFromBoard(board) : 0), [board]);

  function handleDragStart(event: DragStartEvent) {
    draggingRef.current = true;
    setActiveId(String(event.active.id));
  }

  async function handleDragEnd(event: DragEndEvent) {
    draggingRef.current = false;
    setActiveId(null);
    const { active, over } = event;
    if (!board || !cardColumns || !over) return;

    const cardId = String(active.id);
    const toStage = over.id as Stage;
    const fromStage = active.data.current?.stage as Stage | undefined;
    // R14: a card whose parent epic is mid-run is locked — execute-epic owns its `stage:*` labels
    // until the run ends, so a drag here would race the runner. The draggable is already disabled;
    // re-check off the payload so a synthetic/keyboard drop can't slip past it either.
    if (active.data.current?.dragLocked === true) return;
    if (!fromStage || fromStage === toStage) return;

    const card = cardColumns[fromStage]?.find((c) => c.id === cardId);
    if (!card) return;

    setOptimistic({
      base: board.version,
      columns: moveCardBetweenColumns(cardColumns, cardId, toStage),
    });

    try {
      const res = await fetch(`/api/projects/${slug}/cards/${cardId}/move`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toStage } satisfies MoveRequest),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `Move failed (${res.status})`);
      }
      // The move bumped the snapshot version; adopt the authoritative post-move board the route
      // returns so versionRef advances past the write. Without this the next poll sends the stale
      // version and the non-blocking poll path serves the retained pre-move snapshot stamped with the
      // new version — reverting the just-moved card (anton-4g35). Guard on draggingRef exactly like
      // the poll: if another drag started while this POST was in flight, keep that live optimistic
      // board and let its own move settle the version rather than clobber it here.
      const data = (await res.json().catch(() => null)) as { board?: Board } | null;
      if (data?.board && !draggingRef.current) {
        versionRef.current = data.board.version;
        setBoard(data.board);
        // The adopted board already reflects the move, so the override has nothing left to say.
        // (A boardless fail-soft `{ ok: true }` deliberately keeps it, so a persisted move isn't
        // rolled back on screen; a later poll reconciles it.)
        setOptimistic(null);
      }
      toast.success(`Moved "${card.title}" to ${STAGE_LABELS[toStage]}`);
    } catch (err) {
      // Dropping the override reverts to the untouched server board — no snapshot to restore.
      setOptimistic(null);
      toast.error(err instanceof Error ? err.message : "Failed to move card");
    }
  }

  if (error) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-destructive/30 p-8 text-center">
        <TriangleAlertIcon className="size-6 text-destructive" aria-hidden="true" />
        <p className="text-sm text-destructive">{error}</p>
        <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </Button>
      </div>
    );
  }

  if (!board) {
    return <BoardSkeleton />;
  }

  return (
    <DndContext
      // Stable id → deterministic aria-describedby. dnd-kit's useUniqueId falls back to a
      // module-level counter that drifts between SSR and hydration (DndDescribedBy-0 vs -N);
      // passing an explicit id short-circuits it and kills the hydration mismatch. Scope by
      // slug so multiple boards on a page still get distinct, deterministic ids.
      id={`epic-board-${slug}`}
      sensors={sensors}
      collisionDetection={closestCorners}
      modifiers={[restrictToWindowEdges]}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => {
        draggingRef.current = false;
        setActiveId(null);
      }}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <EpicHeader
          slug={slug}
          epics={epics}
          featureCount={featureCount}
          filter={epicFilter}
          budgetAware={budgetAware}
        />
        <div className="flex items-center gap-2 pb-2">
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="text-subtle">Sort</span>
            <select
              aria-label="Sort cards"
              value={sort}
              onChange={(e) => setSort(e.target.value as BoardSort)}
              className={sortSelectClassName}
            >
              {BOARD_SORTS.map((option) => (
                <option key={option} value={option}>
                  {BOARD_SORT_LABELS[option]}
                </option>
              ))}
            </select>
          </label>
          <SyncStatusBadge sync={board.sync} />
        </div>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {STAGES.map((stage) => (
          <BoardColumn
            key={stage}
            stage={stage}
            cards={sortedColumns?.[stage] ?? []}
            slug={slug}
            budgetAware={budgetAware}
            onOpenTicket={setOpenTicketId}
          />
        ))}
      </div>
      <DragOverlay>
        {activeCard ? <FeatureCard slug={slug} card={activeCard} overlay /> : null}
      </DragOverlay>
      <TicketDialog
        slug={slug}
        ticketId={openTicketId}
        open={openTicketId !== null}
        onClose={() => setOpenTicketId(null)}
        // A saved/deleted ticket may change title, stage, or drop off the board — force a fresh
        // load so the cards reflect it.
        onSaved={() => setAttempt((n) => n + 1)}
        onDeleted={() => setAttempt((n) => n + 1)}
      />
    </DndContext>
  );
}
