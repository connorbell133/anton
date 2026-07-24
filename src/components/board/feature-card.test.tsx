// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { toast } from "sonner";

import { FeatureCard } from "@/components/board/feature-card";
import { TypeBadge } from "@/components/board/type-language";
import type { BoardCard } from "@/components/board/board-utils";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const toastError = vi.mocked(toast.error);

/** A ready, backlog child feature. Override `kind`/`runTarget` for the other card kinds. */
function makeCard(over: Partial<BoardCard> = {}): BoardCard {
  return {
    kind: "feature",
    id: "t-1",
    title: "Loose task",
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
    epicId: "e-1",
    epicTitle: "Parent epic",
    railColorIndex: 0,
    runTarget: false,
    dragLocked: false,
    rank: 0,
    priority: 4,
    ...over,
  };
}

const standalone = (over: Partial<BoardCard> = {}): BoardCard =>
  makeCard({
    kind: "standalone",
    id: "s-1",
    runTarget: true,
    epicId: undefined,
    epicTitle: undefined,
    railColorIndex: undefined,
    ...over,
  });

const epicEmpty = (over: Partial<BoardCard> = {}): BoardCard =>
  makeCard({
    kind: "epic-empty",
    id: "e-1",
    title: "Parent epic",
    type: "epic",
    runTarget: true,
    ...over,
  });

const root = (id: string) => document.querySelector(`[data-card-id="${id}"]`)!;

/** Quiet the ambient calls a rendered card makes (ClaimControl's operator lookup). */
function stubFetch(impl?: (url: string) => Promise<Response>) {
  const mock = vi.fn(async (url: string) => {
    if (impl && !String(url).includes("/api/operator")) return impl(String(url));
    return new Response(JSON.stringify({ operator: "me" }), { status: 200 });
  });
  vi.stubGlobal("fetch", mock as unknown as typeof fetch);
  return mock;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  toastError.mockClear();
});

describe("FeatureCard — a child feature", () => {
  it("renders the work's own identity: title, id, type badge, agent and risk", () => {
    stubFetch();
    render(<FeatureCard slug="anton" card={makeCard({ agent: "nextjs", risk: "high" })} />);
    expect(screen.getByText("Loose task")).toBeTruthy();
    expect(screen.getByText("t-1")).toBeTruthy();
    expect(screen.getByText("Task")).toBeTruthy();
    expect(screen.getByText("nextjs")).toBeTruthy();
    expect(screen.getByText("risk:high")).toBeTruthy();
  });

  it("offers neither Approve nor delete — a child is not a run target", () => {
    // The approve/claim routes gate on beads.isRunTarget and would 422 a child id; delete is an
    // epic-level decision that lives on the epic detail page.
    stubFetch();
    render(<FeatureCard slug="anton" card={makeCard()} />);
    expect(screen.queryByRole("button", { name: /approve/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /delete/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /claim/i })).toBeNull();
  });

  it("names its epic and links into it; a standalone card shows no epic at all", () => {
    stubFetch();
    render(<FeatureCard slug="anton" card={makeCard()} />);
    const link = screen.getByRole("link", { name: "Parent epic" });
    expect(link.getAttribute("href")).toBe("/projects/anton/epics/e-1");

    cleanup();
    render(<FeatureCard slug="anton" card={standalone()} />);
    expect(screen.queryByText("Parent epic")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("opens the ticket dialog for its own id when the card body is clicked", () => {
    stubFetch();
    const onOpen = vi.fn();
    render(<FeatureCard slug="anton" card={makeCard()} onOpen={onOpen} />);
    fireEvent.click(screen.getByRole("button", { name: 'Open task "Loose task"' }));
    expect(onOpen).toHaveBeenCalledWith("t-1");
  });

  it("keeps a click on the PR link off the open-ticket callback", () => {
    stubFetch();
    const onOpen = vi.fn();
    render(
      <FeatureCard
        slug="anton"
        card={makeCard({ stage: "in-review", prRef: "gh-42", prUrl: "https://x/pull/42" })}
        onOpen={onOpen}
      />,
    );
    const pr = screen.getByRole("link", { name: /#42/ });
    fireEvent.click(pr);
    expect(onOpen).not.toHaveBeenCalled();
  });
});

describe("FeatureCard — run targets", () => {
  it("offers Approve & run on a ready, unapproved standalone card in the backlog", () => {
    stubFetch();
    render(<FeatureCard slug="anton" card={standalone()} />);
    expect(screen.getByRole("button", { name: /Approve & run/ })).toBeTruthy();
  });

  it("drops the run affordance once the standalone card is approved", () => {
    stubFetch();
    render(<FeatureCard slug="anton" card={standalone({ approved: true })} />);
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
  });

  it("offers Approve on a childless epic card — the epic still needs approving somewhere", () => {
    stubFetch();
    render(<FeatureCard slug="anton" card={epicEmpty()} />);
    expect(screen.getByRole("button", { name: /Approve/ })).toBeTruthy();
    // It stands in for the epic, so its body deep-links to the epic page rather than a dialog.
    expect(screen.getByRole("link", { name: /Open epic/ }).getAttribute("href")).toBe(
      "/projects/anton/epics/e-1",
    );
  });

  it("hides Approve behind an open blocker and says what is blocking", () => {
    // The approve route 409s a not-ready target, so the card must not offer an action that fails.
    stubFetch();
    render(<FeatureCard slug="anton" card={standalone({ ready: false, blockedBy: ["t-9"] })} />);
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
    expect(screen.getByText("blocked by t-9")).toBeTruthy();
  });

  it("marks a snoozed card, dims it, and keeps it off the runtime's plate", () => {
    stubFetch();
    render(<FeatureCard slug="anton" card={standalone({ deferred: true })} />);
    expect(screen.getByText("snoozed")).toBeTruthy();
    expect(root("s-1").className).toContain("opacity-60");
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
    // The toggle flips to restore.
    expect(screen.getByLabelText("Un-snooze")).toBeTruthy();
  });

  it("reverts the optimistic approve and toasts when the route rejects it", async () => {
    stubFetch(async () =>
      new Response(JSON.stringify({ error: "not ready" }), { status: 409 }),
    );
    render(<FeatureCard slug="anton" card={standalone()} />);
    fireEvent.click(screen.getByRole("button", { name: /Approve & run/ }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("not ready"));
    // The button comes back — the optimistic "approved" flag was rolled back, not left stuck.
    expect(screen.getByRole("button", { name: /Approve & run/ })).toBeTruthy();
  });
});

describe("FeatureCard — outcomes", () => {
  it("marks an abandoned card with its own chip and never with the shipped/done tint", () => {
    stubFetch();
    const { container } = render(
      <FeatureCard
        slug="anton"
        card={makeCard({ stage: "done", status: "closed", prRef: "gh-42" })}
      />,
    );
    expect(container.innerHTML).not.toContain("abandoned");
    expect(container.innerHTML).toContain("text-stage-done");

    cleanup();
    const dropped = render(
      <FeatureCard
        slug="anton"
        card={makeCard({ stage: "done", status: "closed", prRef: "gh-42", abandoned: true })}
      />,
    );
    expect(dropped.container.innerHTML).toContain("abandoned");
    // Closed, but nothing shipped — the done tint belongs to delivered work only.
    expect(dropped.container.innerHTML).not.toContain("text-stage-done");
  });

  it("shows the working pulse on an implementing card with no PR yet", () => {
    stubFetch();
    render(<FeatureCard slug="anton" card={makeCard({ stage: "implementing" })} />);
    expect(screen.getByText("working")).toBeTruthy();
  });

  it("marks a self-filed, still-unread bug", () => {
    stubFetch();
    render(<FeatureCard slug="anton" card={standalone({ type: "bug", unread: true })} />);
    expect(screen.getByLabelText("Unread")).toBeTruthy();
    expect(screen.getByText("Bug")).toBeTruthy();
  });
});

describe("TypeBadge", () => {
  it("labels an epic distinctly from a ticket type", () => {
    const { container } = render(<TypeBadge type="epic" />);
    expect(container.textContent).toContain("Epic");
  });
});
