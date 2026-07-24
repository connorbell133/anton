import { describe, expect, it } from "vitest";
import {
  EPIC_RAIL_RAILS,
  STAGE_ACCENT_DOT,
  STAGE_LABELS,
  compareBacklogEpics,
  epicFilterFromSearchParams,
  epicFilterQueryString,
  epicRailClass,
  epicsFromBoard,
  featureCountFromBoard,
  flattenBoard,
  moveCardBetweenColumns,
  prLabel,
  sortCards,
  ticketProgress,
  type BoardCard,
} from "@/components/board/board-utils";
import {
  STAGES,
  type Board,
  type Epic,
  type Stage,
  type StandaloneItem,
  type Ticket,
} from "@/lib/types";

function makeTicket(id: string, over: Partial<Ticket> = {}): Ticket {
  return {
    id,
    title: id,
    status: "open",
    stage: "backlog",
    assignee: null,
    createdAt: "",
    createdBy: null,
    deferred: false,
    abandoned: false,
    ...over,
  };
}

/** A ready, rank-0 backlog epic; override the dependency/sort fields per test. */
function makeEpic(id: string, over: Partial<Epic> = {}): Epic {
  return {
    id,
    title: id,
    approved: false,
    stage: "backlog",
    assignee: null,
    createdAt: "",
    createdBy: null,
    blockedBy: [],
    ready: true,
    rank: 0,
    priority: 4,
    abandoned: false,
    tickets: [],
    ...over,
  };
}

describe("ticketProgress", () => {
  it("counts done tickets against the total", () => {
    const tickets = [makeTicket("a", { stage: "done" }), makeTicket("b")];
    expect(ticketProgress({ tickets })).toEqual({ done: 1, total: 2, pct: 50 });
  });

  it("drops abandoned tickets from both sides — won't-do work is out of scope, not shipped", () => {
    const tickets = [
      makeTicket("a", { stage: "done" }),
      makeTicket("b", { stage: "done", status: "closed", abandoned: true }),
    ];
    // The abandoned ticket neither inflates `done` nor holds the epic below 100%.
    expect(ticketProgress({ tickets })).toEqual({ done: 1, total: 1, pct: 100 });
  });
});

describe("STAGE_LABELS", () => {
  it("has a human label for every stage", () => {
    for (const stage of STAGES) {
      expect(STAGE_LABELS[stage]).toBeTruthy();
    }
  });
});

describe("STAGE_ACCENT_DOT", () => {
  it("has an accent class for every stage", () => {
    for (const stage of STAGES) {
      expect(STAGE_ACCENT_DOT[stage]).toBeTruthy();
    }
  });
});

describe("compareBacklogEpics", () => {
  it("orders ready-first, then rank, then priority, then createdAt", () => {
    const ready = makeEpic("ready", { ready: true, rank: 5 });
    const blocked = makeEpic("blocked", { ready: false, blockedBy: ["x"], rank: 0 });
    // Ready beats a lower-rank blocked epic.
    expect([blocked, ready].sort(compareBacklogEpics).map((e) => e.id)).toEqual(["ready", "blocked"]);

    // Among ready epics, a blocker (lower rank) precedes what it blocks (higher rank).
    const blocker = makeEpic("blocker", { rank: 0 });
    const dependent = makeEpic("dependent", { rank: 1 });
    expect([dependent, blocker].sort(compareBacklogEpics).map((e) => e.id)).toEqual([
      "blocker",
      "dependent",
    ]);

    // Same rank → priority (0=critical wins) → createdAt tiebreak.
    const p0 = makeEpic("p0", { priority: 0, createdAt: "2026-01-02" });
    const p2 = makeEpic("p2", { priority: 2, createdAt: "2026-01-01" });
    expect([p2, p0].sort(compareBacklogEpics).map((e) => e.id)).toEqual(["p0", "p2"]);
  });
});


// ── Feature-first cards ────────────────────────────────────────────────────

function makeStandalone(id: string, over: Partial<StandaloneItem> = {}): StandaloneItem {
  return {
    id,
    title: id,
    type: "task",
    status: "open",
    stage: "backlog",
    approved: false,
    assignee: null,
    createdAt: "",
    createdBy: null,
    blockedBy: [],
    ready: true,
    unread: false,
    deferred: false,
    abandoned: false,
    ...over,
  };
}

function emptyColumns<T>(): Record<Stage, T[]> {
  return Object.fromEntries(STAGES.map((s) => [s, [] as T[]])) as Record<Stage, T[]>;
}

/** A board carrying the given epics (placed at each epic's own stage) and standalone items. */
function makeBoard(epics: Epic[], standaloneItems: StandaloneItem[] = []): Board {
  const columns = emptyColumns<Epic>();
  for (const epic of epics) columns[epic.stage].push(epic);
  const standalone = emptyColumns<StandaloneItem>();
  for (const item of standaloneItems) standalone[item.stage].push(item);
  return {
    projectSlug: "tmp",
    version: "1:sync",
    columns,
    standalone,
    sync: { state: "synced", lastSyncedAt: 1, lastPushedAt: 1, unpushedCount: 0, lastError: null },
  };
}

const idsAt = (columns: Record<Stage, BoardCard[]>, stage: Stage) => columns[stage].map((c) => c.id);

describe("flattenBoard", () => {
  it("places each of an epic's children in the column matching that child's own stage", () => {
    // The whole point of the surface: one epic's work can span three columns at once, and the board
    // reports where the WORK is, not where the epic is.
    const epic = makeEpic("e1", {
      stage: "implementing",
      tickets: [
        makeTicket("t-backlog", { stage: "backlog" }),
        makeTicket("t-impl", { stage: "implementing" }),
        makeTicket("t-review", { stage: "in-review" }),
      ],
    });
    const columns = flattenBoard(makeBoard([epic]));
    expect(idsAt(columns, "backlog")).toEqual(["t-backlog"]);
    expect(idsAt(columns, "implementing")).toEqual(["t-impl"]);
    expect(idsAt(columns, "in-review")).toEqual(["t-review"]);
    expect(idsAt(columns, "done")).toEqual([]);
  });

  it("puts a closed child in the done column", () => {
    const epic = makeEpic("e1", {
      tickets: [makeTicket("t-done", { stage: "done", status: "closed" })],
    });
    expect(idsAt(flattenBoard(makeBoard([epic])), "done")).toEqual(["t-done"]);
  });

  it("gives a childless epic exactly one epic-empty card in the epic's own stage", () => {
    const epic = makeEpic("e1", { stage: "in-review" });
    const columns = flattenBoard(makeBoard([epic]));
    expect(idsAt(columns, "in-review")).toEqual(["e1"]);
    expect(columns["in-review"][0]!.kind).toBe("epic-empty");
    expect(idsAt(columns, "backlog")).toEqual([]);
  });

  it("still cards an all-abandoned epic's children, and does not also emit an epic-empty card", () => {
    // Abandoned is a display state, not an exclusion — the work happened and its outcome is
    // "won't do", which the card says out loud. An epic with abandoned children is not childless.
    const epic = makeEpic("e1", {
      tickets: [makeTicket("t-drop", { stage: "done", status: "closed", abandoned: true })],
    });
    const columns = flattenBoard(makeBoard([epic]));
    expect(idsAt(columns, "done")).toEqual(["t-drop"]);
    expect(columns.done[0]!.kind).toBe("feature");
    expect(STAGES.flatMap((s) => idsAt(columns, s))).not.toContain("e1");
  });

  it("cards a standalone item with no epic and no rail", () => {
    const columns = flattenBoard(makeBoard([], [makeStandalone("s-1", { type: "bug" })]));
    const card = columns.backlog[0]!;
    expect(card.kind).toBe("standalone");
    expect(card.type).toBe("bug");
    expect(card.epicId).toBeUndefined();
    expect(card.railColorIndex).toBeUndefined();
  });

  it("marks only run targets as approvable — a child feature never is", () => {
    // Mirrors beads.isRunTarget: an epic, or a parentless task/bug. The approve route gates on the
    // same predicate, so a card must never offer an action the route would 422.
    const withChild = makeEpic("e1", { tickets: [makeTicket("t-1")] });
    const childless = makeEpic("e2");
    const columns = flattenBoard(makeBoard([withChild, childless], [makeStandalone("s-1")]));
    const byId = new Map(columns.backlog.map((c) => [c.id, c]));
    expect(byId.get("t-1")!.runTarget).toBe(false);
    expect(byId.get("e2")!.runTarget).toBe(true);
    expect(byId.get("s-1")!.runTarget).toBe(true);
  });

  it("locks drag on a child whose epic is mid-run, and frees it once the epic isn't", () => {
    // R14: execute-epic writes stage:* labels on children while it runs, so a drag would race it.
    const running = makeEpic("e1", {
      stage: "implementing",
      tickets: [makeTicket("t-1", { stage: "backlog" })],
    });
    expect(flattenBoard(makeBoard([running])).backlog[0]!.dragLocked).toBe(true);

    const parked = makeEpic("e1", { stage: "backlog", tickets: [makeTicket("t-1")] });
    expect(flattenBoard(makeBoard([parked])).backlog[0]!.dragLocked).toBe(false);
  });

  it("gives each epic a distinct rail index, stable across calls on the same board", () => {
    const board = makeBoard([
      makeEpic("e1", { tickets: [makeTicket("t-1")] }),
      makeEpic("e2", { tickets: [makeTicket("t-2")] }),
    ]);
    const first = flattenBoard(board).backlog;
    const second = flattenBoard(board).backlog;
    expect(first[0]!.railColorIndex).not.toBe(first[1]!.railColorIndex);
    expect(second.map((c) => c.railColorIndex)).toEqual(first.map((c) => c.railColorIndex));
  });

  it("filters to the selected epics, and treats an empty filter as all epics", () => {
    const board = makeBoard(
      [makeEpic("e1", { tickets: [makeTicket("t-1")] }), makeEpic("e2", { tickets: [makeTicket("t-2")] })],
      [makeStandalone("s-1")],
    );
    expect(idsAt(flattenBoard(board, ["e2"]), "backlog")).toEqual(["t-2"]);
    // Default (all epics) keeps standalone work, which belongs to no epic.
    expect(idsAt(flattenBoard(board, []), "backlog")).toEqual(["t-1", "t-2", "s-1"]);
  });

  it("keeps an epic's rail colour when the board is filtered down to it", () => {
    const board = makeBoard([
      makeEpic("e1", { tickets: [makeTicket("t-1")] }),
      makeEpic("e2", { tickets: [makeTicket("t-2")] }),
    ]);
    const unfiltered = flattenBoard(board).backlog.find((c) => c.id === "t-2")!;
    const filtered = flattenBoard(board, ["e2"]).backlog[0]!;
    expect(filtered.railColorIndex).toBe(unfiltered.railColorIndex);
  });
});

describe("epicsFromBoard / featureCountFromBoard", () => {
  it("flattens every epic in column order and counts their children", () => {
    const board = makeBoard([
      makeEpic("late", { stage: "done", tickets: [makeTicket("t-3")] }),
      makeEpic("early", { stage: "backlog", tickets: [makeTicket("t-1"), makeTicket("t-2")] }),
    ]);
    expect(epicsFromBoard(board).map((e) => e.id)).toEqual(["early", "late"]);
    expect(featureCountFromBoard(board)).toBe(3);
  });
});

describe("epicRailClass", () => {
  it("cycles the palette past its size and has no rail without an epic", () => {
    expect(epicRailClass(0)).toBe(EPIC_RAIL_RAILS[0]);
    expect(epicRailClass(EPIC_RAIL_RAILS.length)).toBe(EPIC_RAIL_RAILS[0]);
    expect(epicRailClass(undefined)).toBeUndefined();
  });
});

describe("prLabel", () => {
  it("shortens a bead external-ref to a #number, falling back to the raw ref", () => {
    expect(prLabel("gh-218")).toBe("#218");
    expect(prLabel("https://github.com/o/r/pull/42")).toBe("#42");
    expect(prLabel("no-number")).toBe("no-number");
  });
});

describe("sortCards", () => {
  function card(id: string, over: Partial<BoardCard> = {}): BoardCard {
    return {
      kind: "feature",
      id,
      title: id,
      type: "task",
      status: "open",
      stage: "backlog",
      assignee: null,
      createdAt: "",
      approved: false,
      blockedBy: [],
      ready: true,
      unread: false,
      deferred: false,
      abandoned: false,
      runTarget: false,
      dragLocked: false,
      rank: 0,
      priority: 4,
      ...over,
    };
  }

  it("leaves order untouched for the default sort", () => {
    const cards = [card("b"), card("a"), card("c")];
    expect(sortCards(cards, "default")).toBe(cards);
  });

  it("orders by risk high→low, unknown/absent last", () => {
    const cards = [card("low", { risk: "low" }), card("none"), card("high", { risk: "high" }), card("med", { risk: "med" })];
    expect(sortCards(cards, "risk").map((c) => c.id)).toEqual(["high", "med", "low", "none"]);
  });

  it("orders by size large→small", () => {
    const cards = [card("s", { size: "S" }), card("l", { size: "L" }), card("m", { size: "M" })];
    expect(sortCards(cards, "size").map((c) => c.id)).toEqual(["l", "m", "s"]);
  });

  it("falls back to dependency-aware order when both cards have an unknown tier", () => {
    // Both unknown → the tier delta is NaN; the comparator must fall through to rank order rather
    // than freeze the input order.
    const cards = [card("dependent", { rank: 1 }), card("blocker", { rank: 0 })];
    expect(sortCards(cards, "risk").map((c) => c.id)).toEqual(["blocker", "dependent"]);
  });

  it("always sinks blocked cards to the bottom regardless of criteria", () => {
    const cards = [
      card("blocked-high", { risk: "high", ready: false, blockedBy: ["x"] }),
      card("ready-low", { risk: "low" }),
      card("ready-med", { risk: "med" }),
    ];
    expect(sortCards(cards, "risk").map((c) => c.id)).toEqual([
      "ready-med",
      "ready-low",
      "blocked-high",
    ]);
  });

  it("does not mutate the input array", () => {
    const cards = [card("s", { size: "S" }), card("l", { size: "L" })];
    const before = cards.map((c) => c.id);
    sortCards(cards, "size");
    expect(cards.map((c) => c.id)).toEqual(before);
  });
});

describe("moveCardBetweenColumns", () => {
  function makeColumns(): Record<Stage, BoardCard[]> {
    const epic = makeEpic("e1", { tickets: [makeTicket("t-1", { title: "Feature 1" })] });
    return flattenBoard(makeBoard([epic]));
  }

  it("moves the card to the target stage and updates its stage field", () => {
    const next = moveCardBetweenColumns(makeColumns(), "t-1", "implementing");
    expect(next.backlog).toEqual([]);
    expect(next.implementing).toHaveLength(1);
    expect(next.implementing[0]).toMatchObject({ id: "t-1", stage: "implementing" });
  });

  it("is a no-op when the card id doesn't exist", () => {
    const columns = makeColumns();
    expect(moveCardBetweenColumns(columns, "missing", "done")).toEqual(columns);
  });

  it("leaves the other columns untouched", () => {
    const columns = makeColumns();
    columns.done.push({ ...columns.backlog[0]!, id: "t-9", stage: "done" });
    const next = moveCardBetweenColumns(columns, "t-1", "implementing");
    expect(next.done.map((c) => c.id)).toEqual(["t-9"]);
    expect(next["in-review"]).toEqual([]);
  });

  it("re-sorts a move that lands in the backlog into dependency-aware order", () => {
    // A blocked card dragged back to the backlog must settle below the ready cards already there,
    // not jump to the top — the optimistic prepend is reconciled with compareBacklogCards.
    const columns = flattenBoard(
      makeBoard([
        makeEpic("e1", { rank: 0, tickets: [makeTicket("ready-a")] }),
        makeEpic("e2", { rank: 1, tickets: [makeTicket("ready-b")] }),
        makeEpic("e3", {
          stage: "backlog",
          rank: 2,
          ready: false,
          blockedBy: ["e1"],
          tickets: [makeTicket("blocked", { stage: "implementing" })],
        }),
      ]),
    );
    const next = moveCardBetweenColumns(columns, "blocked", "backlog");
    expect(next.backlog.map((c) => c.id)).toEqual(["ready-a", "ready-b", "blocked"]);
    expect(next.implementing).toEqual([]);
  });
});

describe("epic filter ↔ URL", () => {
  it("deserialises an absent param to the all-epics default", () => {
    expect(epicFilterFromSearchParams(new URLSearchParams())).toEqual([]);
    expect(epicFilterFromSearchParams(new URLSearchParams("epic="))).toEqual([]);
  });

  it("round-trips a selection, dropping blanks and duplicates", () => {
    const parsed = epicFilterFromSearchParams(new URLSearchParams("epic=e1,,e2, e1 "));
    expect(parsed).toEqual(["e1", "e2"]);
    expect(epicFilterQueryString(parsed)).toBe("?epic=e1%2Ce2");
    expect(epicFilterFromSearchParams(new URLSearchParams(epicFilterQueryString(parsed)))).toEqual(
      parsed,
    );
  });

  it("serialises the all-epics default as a bare pathname", () => {
    expect(epicFilterQueryString([])).toBe("");
  });
});
