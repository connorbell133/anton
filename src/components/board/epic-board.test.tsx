// @vitest-environment jsdom
/**
 * The feature-first board: cards are the epics' CHILDREN, each in the column matching its own
 * derived stage, with the epic demoted to a header menu.
 *
 * The headline regression this suite guards is anton-4g35 — a board drag-move must not snap back.
 * The bug: handleDragEnd optimistically moved a card but the move endpoint answered `{ ok: true }`
 * only, so the client never advanced its version token. The next poll then sent the STALE version,
 * the non-blocking poll path served the retained PRE-MOVE snapshot stamped with the already-
 * advanced version, and the client wholesale-reverted the just-moved card. The fix: the endpoint
 * returns the post-move board and the client adopts its version, so the next poll 304s instead of
 * reverting.
 *
 * dnd-kit's keyboard/pointer sensors can't resolve droppables under jsdom's zero-size rects, so we
 * mock @dnd-kit/core to capture the real onDragEnd handler and invoke it directly — exercising the
 * actual handleDragEnd + poll interaction, not a reimplementation.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { DragEndEvent } from "@dnd-kit/core";

import { STAGES, type Board, type Epic, type Stage, type Ticket } from "@/lib/types";
import { STAGE_LABELS } from "@/components/board/board-utils";
import { DONE_CAP } from "@/components/board/board-column";

const LABEL_TO_STAGE = Object.fromEntries(
  STAGES.map((s) => [STAGE_LABELS[s], s]),
) as Record<string, Stage>;

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// The board reads its epic filter out of the URL; tests set it per-case.
let searchParams = new URLSearchParams();
vi.mock("next/navigation", () => ({
  useSearchParams: () => searchParams,
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/projects/tmp",
}));

// Capture the board's onDragEnd so a test can fire a synthetic drop; stub the rest of the dnd-kit
// surface the board subtree touches (droppable/draggable hooks, sensors, overlay) as inert.
let dragEndHandler: ((e: DragEndEvent) => void) | undefined;
vi.mock("@dnd-kit/core", () => ({
  DndContext: ({
    children,
    onDragEnd,
  }: {
    children: React.ReactNode;
    onDragEnd: (e: DragEndEvent) => void;
  }) => {
    dragEndHandler = onDragEnd;
    return children;
  },
  DragOverlay: ({ children }: { children: React.ReactNode }) => children,
  KeyboardSensor: function KeyboardSensor() {},
  PointerSensor: function PointerSensor() {},
  closestCorners: () => [],
  defaultKeyboardCoordinateGetter: () => undefined,
  useSensor: () => ({}),
  useSensors: () => [],
  useDroppable: () => ({ setNodeRef: () => {}, isOver: false }),
  useDraggable: () => ({
    attributes: {},
    listeners: {},
    setNodeRef: () => {},
    setActivatorNodeRef: () => {},
    transform: null,
    isDragging: false,
  }),
}));
vi.mock("@dnd-kit/modifiers", () => ({ restrictToWindowEdges: {} }));
vi.mock("@dnd-kit/utilities", () => ({ CSS: { Translate: { toString: () => "" } } }));

// Import after the mocks are registered.
const { EpicBoard } = await import("@/components/board/epic-board");

function ticket(id: string, stage: Stage): Ticket {
  return {
    id,
    title: id,
    status: stage === "done" ? "closed" : "open",
    type: "task",
    stage,
    assignee: null,
    createdAt: "2026-07-20T00:00:00.000Z",
    createdBy: null,
    deferred: false,
    abandoned: false,
  };
}

function epic(id: string, stage: Stage, tickets: Ticket[] = []): Epic {
  return {
    id,
    title: id,
    approved: false,
    stage,
    assignee: null,
    createdAt: "2026-07-20T00:00:00.000Z",
    createdBy: null,
    blockedBy: [],
    ready: true,
    rank: 0,
    priority: 2,
    abandoned: false,
    tickets,
  };
}

function boardOf(version: string, epics: Epic[]): Board {
  const columns = Object.fromEntries(STAGES.map((s) => [s, [] as Epic[]])) as Record<Stage, Epic[]>;
  for (const e of epics) columns[e.stage].push(e);
  const standalone = Object.fromEntries(
    STAGES.map((s) => [s, []]),
  ) as unknown as Board["standalone"];
  return {
    projectSlug: "tmp",
    version,
    columns,
    standalone,
    sync: { state: "synced", lastSyncedAt: 1, lastPushedAt: 1, unpushedCount: 0, lastError: null },
  };
}

/** A board with one backlog epic whose single child sits in `cardStage`. */
function board(version: string, cardStage: Stage): Board {
  return boardOf(version, [epic("anton-e1", "backlog", [ticket("anton-1", cardStage)])]);
}

/** The column a card currently lives in — the nearest ancestor holding a column heading. */
function columnOf(cardId: string): Stage | undefined {
  let el: HTMLElement | null = document.querySelector(`[data-card-id="${cardId}"]`);
  while (el) {
    const heading = el.querySelector("h2");
    if (heading?.textContent) return LABEL_TO_STAGE[heading.textContent];
    el = el.parentElement;
  }
  return undefined;
}

/** The count badge rendered in a column's header. */
function headerCount(stage: Stage): string | undefined {
  const heading = [...document.querySelectorAll("h2")].find(
    (h) => h.textContent === STAGE_LABELS[stage],
  );
  return heading?.parentElement?.querySelector("span:last-of-type")?.textContent ?? undefined;
}

/** Answers the operator lookup; everything else falls through to `impl`. */
function stubFetch(impl: (url: string) => Response | Promise<Response>) {
  const mock = vi.fn(async (url: string) => {
    if (String(url).includes("/api/operator")) {
      return new Response(JSON.stringify({ operator: "me" }), { status: 200 });
    }
    return impl(String(url));
  });
  vi.stubGlobal("fetch", mock as unknown as typeof fetch);
  return mock;
}

afterEach(() => {
  cleanup();
  dragEndHandler = undefined;
  searchParams = new URLSearchParams();
  vi.restoreAllMocks();
});

describe("EpicBoard — features as cards", () => {
  it("renders one epic's children in each of the columns they are actually in", () => {
    // The whole point of the surface: an epic sitting in `implementing` whose work spans backlog
    // and in-review reports where the WORK is, not where the epic is.
    stubFetch(() => new Response(null, { status: 304 }));
    const initial = boardOf("1:sync", [
      epic("anton-e1", "implementing", [
        ticket("anton-1", "backlog"),
        ticket("anton-2", "in-review"),
      ]),
    ]);
    render(<EpicBoard slug="tmp" initialBoard={initial} />);
    expect(columnOf("anton-1")).toBe("backlog");
    expect(columnOf("anton-2")).toBe("in-review");
    // The epic itself never takes a column slot of its own once it has children.
    expect(document.querySelector('[data-card-id="anton-e1"]')).toBeNull();
  });

  it("counts cards in the column header, not epics", () => {
    stubFetch(() => new Response(null, { status: 304 }));
    const initial = boardOf("1:sync", [
      epic("anton-e1", "backlog", [ticket("anton-1", "backlog"), ticket("anton-2", "backlog")]),
      epic("anton-e2", "backlog", [ticket("anton-3", "backlog")]),
    ]);
    render(<EpicBoard slug="tmp" initialBoard={initial} />);
    expect(headerCount("backlog")).toBe("3");
  });

  it("renders the empty state with the column's own wording", () => {
    stubFetch(() => new Response(null, { status: 304 }));
    render(<EpicBoard slug="tmp" initialBoard={board("1:sync", "backlog")} />);
    expect(screen.getByText("No implementing work")).toBeTruthy();
    expect(screen.getByText("No done work")).toBeTruthy();
  });

  it("shows only the selected epic's cards when the URL carries a filter", () => {
    stubFetch(() => new Response(null, { status: 304 }));
    searchParams = new URLSearchParams("epic=anton-e2");
    const initial = boardOf("1:sync", [
      epic("anton-e1", "backlog", [ticket("anton-1", "backlog")]),
      epic("anton-e2", "backlog", [ticket("anton-2", "backlog")]),
    ]);
    render(<EpicBoard slug="tmp" initialBoard={initial} />);
    expect(document.querySelector('[data-card-id="anton-1"]')).toBeNull();
    expect(document.querySelector('[data-card-id="anton-2"]')).toBeTruthy();
  });

  it("caps the done column and reveals the rest behind the expander", () => {
    stubFetch(() => new Response(null, { status: 304 }));
    const done = Array.from({ length: DONE_CAP + 2 }, (_, i) => ticket(`anton-d${i}`, "done"));
    render(
      <EpicBoard slug="tmp" initialBoard={boardOf("1:sync", [epic("anton-e1", "done", done)])} />,
    );
    expect(document.querySelector(`[data-card-id="anton-d${DONE_CAP - 1}"]`)).toBeTruthy();
    expect(document.querySelector(`[data-card-id="anton-d${DONE_CAP}"]`)).toBeNull();
    // The header still counts every card — the cap bounds what renders, not what exists.
    expect(headerCount("done")).toBe(String(DONE_CAP + 2));

    fireEvent.click(screen.getByRole("button", { name: "+2 more" }));
    expect(document.querySelector(`[data-card-id="anton-d${DONE_CAP + 1}"]`)).toBeTruthy();
  });
});

describe("EpicBoard drag-move (anton-4g35)", () => {
  it("keeps a moved feature card put across a poll instead of snapping it back to the old column", async () => {
    // The move POST returns the post-move board stamped "2:sync". A poll THAT SENDS THE PRE-MOVE
    // version ("1:sync") gets the revert board — pre-move data stamped "2:sync" — reproducing the
    // bug; a poll that sends "2:sync" (the fix advanced the token) 304s. So a revert can only happen
    // if the client failed to adopt the move response's version.
    const fetchMock = stubFetch((url) => {
      if (url.includes("/cards/anton-1/move")) {
        return new Response(JSON.stringify({ ok: true, board: board("2:sync", "implementing") }), {
          status: 200,
        });
      }
      // Poll. A stale token (pre-move "1:sync") would be served the revert board; the advanced token
      // ("2:sync") 304s. Match on the version query param.
      if (url.includes("version=2%3Async") || url.includes("version=2:sync")) {
        return new Response(null, { status: 304 });
      }
      return new Response(JSON.stringify({ board: board("2:sync", "backlog") }), { status: 200 });
    });

    render(<EpicBoard slug="tmp" initialBoard={board("1:sync", "backlog")} />);
    expect(columnOf("anton-1")).toBe("backlog");

    // Fire the real handleDragEnd: drop the card from backlog into implementing.
    dragEndHandler?.({
      active: { id: "anton-1", data: { current: { stage: "backlog", dragLocked: false } } },
      over: { id: "implementing" },
    } as unknown as DragEndEvent);

    // Optimistic + authoritative: the card lands in implementing.
    await waitFor(() => expect(columnOf("anton-1")).toBe("implementing"));

    // Now poll (the tab-refocus path runs load() immediately). With the version advanced this 304s;
    // without the fix it would fetch the revert board and snap the card back to backlog.
    fireEvent(document, new Event("visibilitychange"));

    // Give the poll a chance to land, then assert the card never reverted.
    await waitFor(() => {
      const polled = fetchMock.mock.calls.some((c) => String(c[0]).includes("/board?version="));
      expect(polled).toBe(true);
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(columnOf("anton-1")).toBe("implementing");

    // The poll advanced its token off the move response — it asked for the post-move version.
    const pollUrls = fetchMock.mock.calls
      .map((c) => String(c[0]))
      .filter((u) => u.includes("/board?version="));
    expect(pollUrls.some((u) => u.includes("version=2"))).toBe(true);
  });

  it("reverts the card to its original column when the move fails", async () => {
    const fetchMock = stubFetch((url) => {
      if (url.includes("/move")) {
        return new Response(JSON.stringify({ error: "bd is busy" }), { status: 500 });
      }
      return new Response(null, { status: 304 });
    });

    render(<EpicBoard slug="tmp" initialBoard={board("1:sync", "backlog")} />);
    dragEndHandler?.({
      active: { id: "anton-1", data: { current: { stage: "backlog", dragLocked: false } } },
      over: { id: "done" },
    } as unknown as DragEndEvent);

    await waitFor(() =>
      expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("/move"))).toBe(true),
    );
    await waitFor(() => expect(columnOf("anton-1")).toBe("backlog"));
  });

  it("ignores a drop on a card whose epic is mid-run", async () => {
    // R14: execute-epic owns that child's stage:* labels until the run ends, so the drag must not
    // reach the move route at all — the card stays exactly where the runner left it.
    const fetchMock = stubFetch(() => new Response(null, { status: 304 }));
    const initial = boardOf("1:sync", [
      epic("anton-e1", "implementing", [ticket("anton-1", "backlog")]),
    ]);
    render(<EpicBoard slug="tmp" initialBoard={initial} />);

    dragEndHandler?.({
      active: { id: "anton-1", data: { current: { stage: "backlog", dragLocked: true } } },
      over: { id: "done" },
    } as unknown as DragEndEvent);

    await new Promise((r) => setTimeout(r, 0));
    expect(fetchMock.mock.calls.some((c) => String(c[0]).includes("/move"))).toBe(false);
    expect(columnOf("anton-1")).toBe("backlog");
  });
});
