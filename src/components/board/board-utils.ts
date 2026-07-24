/**
 * Pure display helpers for the epic board. Kept dependency-free so they're trivially testable
 * (see board-utils.test.ts) and reusable from both the board and card client components.
 */
import {
  STAGES,
  type Board,
  type Epic,
  type IssueType,
  type Stage,
  type StandaloneItem,
  type Ticket,
} from "@/lib/types";

export const STAGE_LABELS: Record<Stage, string> = {
  backlog: "Backlog",
  implementing: "Implementing",
  "in-review": "In-review",
  done: "Done",
};

/** Per-stage accent dot color — theme-aware semantic tokens from the Atelier design system. */
export const STAGE_ACCENT_DOT: Record<Stage, string> = {
  backlog: "bg-stage-backlog",
  implementing: "bg-stage-implementing",
  "in-review": "bg-stage-in-review",
  done: "bg-stage-done",
};

// ── Work-type language (epic / task / bug) ─────────────────────────────────
//
// One shared vocabulary so every board item reads its type at a glance: a human label, a left rail
// inset, a compact-badge tint, and an icon/text hue — all keyed on the same `--type-*` tokens. The
// icon components live in type-language.tsx (JSX); these string maps stay pure so board-utils is
// trivially testable and shareable by server + client.

export const TYPE_LABELS: Record<IssueType, string> = {
  epic: "Epic",
  task: "Task",
  bug: "Bug",
};

/** Left-rail inset color per work type — mirrors the stage rail's `box-shadow: inset 2px 0`. */
export const TYPE_RAIL: Record<IssueType, string> = {
  epic: "shadow-[inset_2px_0_0_var(--type-epic)]",
  task: "shadow-[inset_2px_0_0_var(--type-task)]",
  bug: "shadow-[inset_2px_0_0_var(--type-bug)]",
};

/** Icon/text hue per work type. */
export const TYPE_TEXT: Record<IssueType, string> = {
  epic: "text-type-epic",
  task: "text-type-task",
  bug: "text-type-bug",
};

/** Compact type-badge tint (border + fill + text), one per work type. */
export const TYPE_BADGE: Record<IssueType, string> = {
  epic: "border-type-epic/30 bg-type-epic/10 text-type-epic",
  task: "border-type-task/30 bg-type-task/10 text-type-task",
  bug: "border-type-bug/30 bg-type-bug/10 text-type-bug",
};

/** Left-border color per stage — used by dependency-graph nodes (`border-l-3`). */
export const STAGE_BORDER_LEFT: Record<Stage, string> = {
  backlog: "border-l-stage-backlog",
  implementing: "border-l-stage-implementing",
  "in-review": "border-l-stage-in-review",
  done: "border-l-stage-done",
};

/** Inset left-rail per stage — the active-stage cue on epic cards. Only implementing (orange) and
 * in-review (blue) carry it; backlog/done cards stay railless. */
export const STAGE_INSET_SHADOW: Record<Stage, string> = {
  backlog: "shadow-[inset_2px_0_0_var(--stage-backlog)]",
  implementing: "shadow-[inset_2px_0_0_var(--stage-implementing)]",
  "in-review": "shadow-[inset_2px_0_0_var(--stage-in-review)]",
  done: "shadow-[inset_2px_0_0_var(--stage-done)]",
};

/** Dot color per agent tag — a stable, warm-matched hue so an agent reads at a glance.
 * Falls back to the neutral subtle color for unknown/absent agents. */
export function agentDotClass(agent?: string): string {
  switch (agent) {
    case "fastapi":
      return "bg-agent-fastapi";
    case "supabase":
      return "bg-agent-supabase";
    case "pydantic":
      return "bg-agent-pydantic";
    case "terraform":
      return "bg-agent-terraform";
    case "docker":
      return "bg-agent-docker";
    case "kubernetes":
      return "bg-agent-kubernetes";
    default:
      return "bg-subtle";
  }
}

/**
 * Ticket completion for an epic: how many of its tickets are `done`, and the total. Abandoned
 * tickets leave the count entirely (anton-a5vc) — they are closed, so counting them would inflate
 * `done` with work that shipped nothing; leaving them in the denominator would instead pin the epic
 * below 100% forever. A won't-do ticket is out of scope, not outstanding.
 */
export function ticketProgress(epic: { tickets: Ticket[] }): {
  done: number;
  total: number;
  pct: number;
} {
  const counted = epic.tickets.filter((t) => !t.abandoned);
  const total = counted.length;
  const done = counted.filter((t) => t.stage === "done").length;
  const pct = total === 0 ? 0 : Math.round((done / total) * 100);
  return { done, total, pct };
}

/**
 * Dependency-aware backlog order, shared by the server board build (board.ts) and the client
 * optimistic reconcile so both agree on one order: ready epics first, then topological rank (a
 * blocker precedes what it blocks), then priority, then created-at, with id as a stable tiebreak.
 */
export function compareBacklogEpics(a: Epic, b: Epic): number {
  if (a.ready !== b.ready) return a.ready ? -1 : 1;
  if (a.rank !== b.rank) return a.rank - b.rank;
  if (a.priority !== b.priority) return a.priority - b.priority;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : 1;
}

/** User-selectable board ordering. `default` keeps the server/dependency-aware order. */
export type BoardSort = "default" | "risk" | "size";

export const BOARD_SORT_LABELS: Record<BoardSort, string> = {
  default: "Default order",
  risk: "Risk",
  size: "Size",
};

// Highest-impact first (rank 0 sorts to the top). Unknown/absent values sort last within
// their block. `med`/`medium` and the size aliases are folded so label spelling never matters.
const RISK_RANK: Record<string, number> = { high: 0, med: 1, medium: 1, low: 2 };
const SIZE_RANK: Record<string, number> = { xl: 0, l: 1, lg: 1, m: 2, md: 2, s: 3, sm: 3, xs: 4 };

function tierRank(value: string | undefined, table: Record<string, number>): number {
  const key = value?.toLowerCase();
  const rank = key ? table[key] : undefined;
  return rank ?? Number.POSITIVE_INFINITY;
}

// ── Feature-first board cards ──────────────────────────────────────────────
//
// The board renders one card per *feature* (a child task/bug) in the column matching that child's
// own derived stage, with the epic demoted to a header menu. `BoardCard` is the client-side view
// model that regroup produces — deliberately NOT part of `@/lib/types`: the wire contract
// (`Board.columns[stage] → Epic[]` with `epic.tickets`) is unchanged, and everything below is a
// pure derivation over data that is already on the wire.

/** What a card is, which decides its affordances (see the design doc's card-kind table). */
export type BoardCardKind =
  /** A child task/bug of an epic, placed at its own stage. Never a run target. */
  | "feature"
  /** A parentless task/bug — an epic-of-one. A run target with no epic rail. */
  | "standalone"
  /** An epic with no children yet. A run target that stands in for itself. */
  | "epic-empty";

export interface BoardCard {
  kind: BoardCardKind;
  id: string;
  title: string;
  /** Work-type language for the badge/icon/rail. `epic` only for `epic-empty`. */
  type: IssueType;
  status: string;
  stage: Stage;
  agent?: string;
  risk?: string;
  size?: string;
  assignee: string | null;
  createdAt: string;
  prRef?: string;
  prUrl?: string;
  /** Has the `approved` label. Meaningless for `feature` (never a run target) — always false. */
  approved: boolean;
  /** Open blockers on this card's own bead; empty for `feature` (children carry no rollup). */
  blockedBy: string[];
  ready: boolean;
  unread: boolean;
  deferred: boolean;
  abandoned: boolean;
  /** The parent epic (`feature`), or the epic itself (`epic-empty`). Absent for `standalone`. */
  epicId?: string;
  epicTitle?: string;
  /** Index into the epic rail palette; absent when the card carries no epic rail. */
  railColorIndex?: number;
  /** Whether the approve route would accept this id — mirrors `beads.isRunTarget` (bd.ts), the
   * same predicate the approve route and execute-epic gate on. Drives the Approve affordance. */
  runTarget: boolean;
  /** Drag is disabled: the parent epic is mid-run, so execute-epic is writing `stage:*` labels on
   * this child and a human drag would race the runner (R14). */
  dragLocked: boolean;
  /** Dependency-aware sort inputs, inherited from the parent epic for a `feature`. */
  rank: number;
  priority: number;
}

/**
 * Epic rail palette — a card's tie back to its epic. Colour comes from the epic's *position* in the
 * board's epic order, not a hash of its id: with a handful of epics an index cannot collide below
 * the palette size, and it is deterministic across renders without any extra bookkeeping. Beyond
 * the palette the index cycles (a repeated hue among many epics beats a neutral no-op rail).
 */
export const EPIC_RAIL_RAILS: string[] = [
  "shadow-[inset_2px_0_0_var(--chart-1)]",
  "shadow-[inset_2px_0_0_var(--chart-2)]",
  "shadow-[inset_2px_0_0_var(--chart-3)]",
  "shadow-[inset_2px_0_0_var(--chart-4)]",
  "shadow-[inset_2px_0_0_var(--chart-5)]",
];

/** The same palette as a dot fill, for the epic header rows. */
export const EPIC_RAIL_DOTS: string[] = [
  "bg-chart-1",
  "bg-chart-2",
  "bg-chart-3",
  "bg-chart-4",
  "bg-chart-5",
];

/** Rail inset class for an epic's palette index; undefined when the card carries no epic. */
export function epicRailClass(index: number | undefined): string | undefined {
  if (index === undefined) return undefined;
  return EPIC_RAIL_RAILS[index % EPIC_RAIL_RAILS.length];
}

/** Dot fill for an epic's palette index; the neutral subtle dot when there is no epic. */
export function epicRailDotClass(index: number | undefined): string {
  if (index === undefined) return "bg-subtle";
  return EPIC_RAIL_DOTS[index % EPIC_RAIL_DOTS.length];
}

/** Short PR label from a bead external-ref: `gh-218` / a URL ending in `/218` → `#218`. */
export function prLabel(ref: string): string {
  const m = /(\d+)\s*$/.exec(ref);
  return m ? `#${m[1]}` : ref;
}

/** Every epic on the board, flattened in column order — the header's list, and the source of each
 * epic's stable `railColorIndex`. */
export function epicsFromBoard(board: Board): Epic[] {
  return STAGES.flatMap((stage) => board.columns[stage] ?? []);
}

/** Every feature card an epic contributes — its children, counted for the header summary. */
export function featureCountFromBoard(board: Board): number {
  return epicsFromBoard(board).reduce((n, epic) => n + epic.tickets.length, 0);
}

/** A child bead's issue_type folded into the board's two-value chip language. Anything that isn't a
 * bug reads as a task — the board only ever shows work items, and `epic` can't be a child. */
function featureType(raw: string | undefined): Exclude<IssueType, "epic"> {
  return raw === "bug" ? "bug" : "task";
}

function emptyCardColumns(): Record<Stage, BoardCard[]> {
  return Object.fromEntries(STAGES.map((stage) => [stage, [] as BoardCard[]])) as Record<
    Stage,
    BoardCard[]
  >;
}

function featureCard(ticket: Ticket, epic: Epic, railColorIndex: number): BoardCard {
  return {
    kind: "feature",
    id: ticket.id,
    title: ticket.title,
    type: featureType(ticket.type),
    status: ticket.status,
    stage: ticket.stage,
    agent: ticket.agent,
    risk: ticket.risk,
    size: ticket.size,
    assignee: ticket.assignee,
    createdAt: ticket.createdAt,
    prRef: ticket.prRef,
    prUrl: ticket.prUrl,
    // A child is never a run target, so it can never be approved into a run of its own.
    approved: false,
    blockedBy: [],
    ready: true,
    unread: false,
    deferred: ticket.deferred,
    abandoned: ticket.abandoned,
    epicId: epic.id,
    epicTitle: epic.title,
    railColorIndex,
    runTarget: false,
    // The runner writes `stage:*` labels on children while the epic runs (execute-epic.ts) — a drag
    // mid-run races it, and the loser is whoever wrote last. Lock rather than reconcile.
    dragLocked: epic.stage === "implementing" || epic.stage === "in-review",
    // Sort by the epic's dependency position so an epic's features stay together in a sorted column.
    rank: epic.rank,
    priority: epic.priority,
  };
}

function standaloneCard(item: StandaloneItem): BoardCard {
  return {
    kind: "standalone",
    id: item.id,
    title: item.title,
    type: item.type,
    status: item.status,
    stage: item.stage,
    agent: item.agent,
    risk: item.risk,
    size: item.size,
    assignee: item.assignee,
    createdAt: item.createdAt,
    prRef: item.prRef,
    prUrl: item.prUrl,
    approved: item.approved,
    blockedBy: item.blockedBy,
    ready: item.ready,
    unread: item.unread,
    deferred: item.deferred,
    abandoned: item.abandoned,
    runTarget: true,
    dragLocked: false,
    rank: 0,
    priority: 4,
  };
}

function epicEmptyCard(epic: Epic, railColorIndex: number): BoardCard {
  return {
    kind: "epic-empty",
    id: epic.id,
    title: epic.title,
    type: "epic",
    status: epic.stage === "done" ? "closed" : "open",
    stage: epic.stage,
    agent: epic.agent,
    risk: epic.risk,
    size: epic.size,
    assignee: epic.assignee,
    createdAt: epic.createdAt,
    prRef: epic.prRef,
    prUrl: epic.prUrl,
    approved: epic.approved,
    blockedBy: epic.blockedBy,
    ready: epic.ready,
    unread: false,
    deferred: false,
    abandoned: epic.abandoned,
    epicId: epic.id,
    epicTitle: epic.title,
    railColorIndex,
    runTarget: true,
    dragLocked: false,
    rank: epic.rank,
    priority: epic.priority,
  };
}

/**
 * The feature-first regroup: `Board` → one `BoardCard` per unit of work, keyed to the stage that
 * unit is actually in.
 *
 * - every child of every epic becomes a `feature` card at `ticket.stage` (so one epic's children can
 *   span backlog, implementing and in-review at once — the whole point of the surface);
 * - a childless epic becomes a single `epic-empty` card at the epic's own stage, so an epic that has
 *   not been broken down yet still has somewhere to carry its Approve;
 * - every parentless task/bug becomes a rail-less `standalone` card.
 *
 * `epicFilter` is the header's multi-select (R11): empty means all epics. A non-empty filter is a
 * statement about epics, so standalone cards — which belong to no epic — drop out with it. Rail
 * colours are assigned from the UNFILTERED epic order, so an epic keeps its hue when filtered.
 */
export function flattenBoard(board: Board, epicFilter: string[] = []): Record<Stage, BoardCard[]> {
  const columns = emptyCardColumns();
  const selected = epicFilter.length > 0 ? new Set(epicFilter) : null;

  epicsFromBoard(board).forEach((epic, index) => {
    if (selected && !selected.has(epic.id)) return;
    if (epic.tickets.length === 0) {
      columns[epic.stage].push(epicEmptyCard(epic, index));
      return;
    }
    for (const ticket of epic.tickets) {
      columns[ticket.stage].push(featureCard(ticket, epic, index));
    }
  });

  if (!selected) {
    for (const stage of STAGES) {
      for (const item of board.standalone?.[stage] ?? []) {
        columns[stage].push(standaloneCard(item));
      }
    }
  }

  return columns;
}

/**
 * Dependency-aware card order, the card-level twin of compareBacklogEpics: ready first, then the
 * (epic-inherited) topological rank, then priority, then created-at, with id as a stable tiebreak.
 */
export function compareBacklogCards(a: BoardCard, b: BoardCard): number {
  if (a.ready !== b.ready) return a.ready ? -1 : 1;
  if (a.rank !== b.rank) return a.rank - b.rank;
  if (a.priority !== b.priority) return a.priority - b.priority;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : 1;
}

/**
 * Compare two cards for a chosen board sort. Blocked cards (open blockers, `ready === false`)
 * always sink to the bottom regardless of the criteria; within each block, cards order by the
 * selected criteria (risk high→low or size large→small) and fall back to the shared
 * dependency-aware order so ties stay stable across re-renders.
 */
export function compareCardsBy(
  sort: Exclude<BoardSort, "default">,
  a: BoardCard,
  b: BoardCard,
): number {
  if (a.ready !== b.ready) return a.ready ? -1 : 1;
  const table = sort === "risk" ? RISK_RANK : SIZE_RANK;
  const field = sort === "risk" ? a.risk : a.size;
  const otherField = sort === "risk" ? b.risk : b.size;
  // Subtracting the two tier ranks yields NaN only when BOTH are unknown (Infinity - Infinity);
  // guard on Number.isNaN so that pair falls through to the dependency-aware order. When exactly
  // one is unknown the delta is ±Infinity, which correctly sinks the unknown side last (the UI
  // promise), so we must NOT treat it as a fall-through — only the both-unknown NaN case does.
  const delta = tierRank(field, table) - tierRank(otherField, table);
  if (!Number.isNaN(delta) && delta !== 0) return Math.sign(delta);
  return compareBacklogCards(a, b);
}

/** Returns the cards reordered for the chosen sort. `default` returns the input order unchanged. */
export function sortCards(cards: BoardCard[], sort: BoardSort): BoardCard[] {
  if (sort === "default") return cards;
  return [...cards].sort((a, b) => compareCardsBy(sort, a, b));
}

/** Moves a card (by id) to another stage column, immutably. Used for optimistic drag-and-drop
 * updates before the move API call resolves. No-op if the card isn't found. A move that lands in
 * the backlog is re-sorted (compareBacklogCards) so the prepended card settles into
 * dependency-aware order instead of jumping to the top; other columns keep insertion order
 * (newest-moved first). */
export function moveCardBetweenColumns(
  columns: Record<Stage, BoardCard[]>,
  cardId: string,
  toStage: Stage,
): Record<Stage, BoardCard[]> {
  let moved: BoardCard | undefined;
  const next = emptyCardColumns();

  for (const stage of STAGES) {
    for (const card of columns[stage] ?? []) {
      if (card.id === cardId) {
        moved = card;
      } else {
        next[stage].push(card);
      }
    }
  }

  if (!moved) return columns;
  const inserted = [{ ...moved, stage: toStage }, ...next[toStage]];
  next[toStage] = toStage === "backlog" ? inserted.sort(compareBacklogCards) : inserted;
  return next;
}

// ── Epic filter ↔ URL ──────────────────────────────────────────────────────
//
// Filter state lives in the URL, mirroring the tickets page (tickets-utils.ts): a filtered board is
// shareable and survives a refresh. Serialized as one comma-joined `epic` param.

export const EPIC_FILTER_PARAM = "epic";

/** Reads the epic multi-select out of a URLSearchParams (e.g. from useSearchParams). An absent or
 * empty param is the all-epics default: an empty array. */
export function epicFilterFromSearchParams(searchParams: URLSearchParams): string[] {
  const raw = searchParams.get(EPIC_FILTER_PARAM);
  if (!raw) return [];
  return [...new Set(raw.split(",").map((id) => id.trim()).filter(Boolean))];
}

/** `?epic=a,b` (or `""` for the all-epics default), for router pushes. */
export function epicFilterQueryString(epicIds: string[]): string {
  const ids = [...new Set(epicIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) return "";
  return `?${new URLSearchParams({ [EPIC_FILTER_PARAM]: ids.join(",") }).toString()}`;
}
