// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { EpicHeader } from "@/components/board/epic-header";
import type { Epic, Ticket } from "@/lib/types";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/projects/anton",
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const toastError = vi.mocked(toast.error);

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

/** A ready, unapproved backlog epic — i.e. one that needs approving. */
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

function stubFetch(impl?: (url: string) => Promise<Response>) {
  const mock = vi.fn(async (url: string) => {
    if (impl && !String(url).includes("/api/operator")) return impl(String(url));
    return new Response(JSON.stringify({ operator: "me" }), { status: 200 });
  });
  vi.stubGlobal("fetch", mock as unknown as typeof fetch);
  return mock;
}

/** The row for an epic — the container holding its filter checkbox. */
function rowFor(title: string): HTMLElement {
  const box = screen.getByLabelText(`Show "${title}" on the board`);
  return box.closest("div")!.parentElement as HTMLElement;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  push.mockClear();
  toastError.mockClear();
});

describe("EpicHeader summary", () => {
  it("reports epic count, feature count and how many epics are waiting on approval", () => {
    stubFetch();
    const epics = [
      makeEpic("e1", { tickets: [makeTicket("t-1"), makeTicket("t-2")] }),
      makeEpic("e2", { approved: true, tickets: [makeTicket("t-3")] }),
      makeEpic("e3", { ready: false, blockedBy: ["e1"] }),
    ];
    const { container } = render(
      <EpicHeader slug="anton" epics={epics} featureCount={3} filter={[]} />,
    );
    const summary = container.querySelector("p")!.textContent!.replace(/\s+/g, " ");
    expect(summary).toContain("3 epics");
    expect(summary).toContain("3 features");
    // Only e1 qualifies: e2 is already approved and e3 is blocked.
    expect(summary).toContain("1 needing approval");
  });
});

describe("EpicHeader rows", () => {
  it("shows done / total progress per epic, excluding abandoned children", () => {
    stubFetch();
    const epic = makeEpic("e1", {
      title: "Ship it",
      tickets: [
        makeTicket("t-1", { stage: "done", status: "closed" }),
        makeTicket("t-2"),
        makeTicket("t-3", { stage: "done", status: "closed", abandoned: true }),
      ],
    });
    render(<EpicHeader slug="anton" epics={[epic]} featureCount={3} filter={[]} />);
    // The abandoned ticket neither inflates `done` nor holds the epic below 100%.
    expect(within(rowFor("Ship it")).getByText(/1 \/ 2/)).toBeTruthy();
  });

  it("offers Approve on a ready, unapproved backlog epic and withholds it once approved", () => {
    stubFetch();
    render(
      <EpicHeader
        slug="anton"
        epics={[makeEpic("e1", { title: "Ready" }), makeEpic("e2", { title: "Done deal", approved: true })]}
        featureCount={0}
        filter={[]}
      />,
    );
    expect(within(rowFor("Ready")).getByRole("button", { name: /Approve/ })).toBeTruthy();
    expect(within(rowFor("Done deal")).queryByRole("button", { name: /Approve/ })).toBeNull();
  });

  it("withholds Approve from a blocked epic and names its blocker instead", () => {
    // Approving enqueues execute-epic immediately, so a blocked epic must not be startable — the
    // approve route rejects a not-ready epic anyway.
    stubFetch();
    render(
      <EpicHeader
        slug="anton"
        epics={[makeEpic("e1", { title: "Waiting", ready: false, blockedBy: ["e0"] })]}
        featureCount={0}
        filter={[]}
      />,
    );
    const row = within(rowFor("Waiting"));
    expect(row.queryByRole("button", { name: /Approve/ })).toBeNull();
    expect(row.getByText("blocked by e0")).toBeTruthy();
  });

  it("links an epic's PR when it carries an external ref", () => {
    stubFetch();
    render(
      <EpicHeader
        slug="anton"
        epics={[makeEpic("e1", { title: "Shipped", stage: "in-review", prRef: "gh-42", prUrl: "https://x/pull/42" })]}
        featureCount={0}
        filter={[]}
      />,
    );
    expect(within(rowFor("Shipped")).getByRole("link", { name: /#42/ }).getAttribute("href")).toBe(
      "https://x/pull/42",
    );
  });

  it("reverts the optimistic approve and toasts when the route rejects it", async () => {
    stubFetch(async () => new Response(JSON.stringify({ error: "not ready" }), { status: 409 }));
    render(
      <EpicHeader slug="anton" epics={[makeEpic("e1", { title: "Ready" })]} featureCount={0} filter={[]} />,
    );
    fireEvent.click(within(rowFor("Ready")).getByRole("button", { name: /Approve/ }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("not ready"));
    expect(within(rowFor("Ready")).getByRole("button", { name: /Approve/ })).toBeTruthy();
  });
});

describe("EpicHeader filter", () => {
  const three = [
    makeEpic("e1", { title: "One" }),
    makeEpic("e2", { title: "Two" }),
    makeEpic("e3", { title: "Three" }),
  ];

  it("defaults to all epics — every box checked and no filter in the URL", () => {
    stubFetch();
    render(<EpicHeader slug="anton" epics={three} featureCount={0} filter={[]} />);
    expect(screen.getByText("All epics")).toBeTruthy();
    for (const title of ["One", "Two", "Three"]) {
      expect((screen.getByLabelText(`Show "${title}" on the board`) as HTMLInputElement).checked).toBe(
        true,
      );
    }
  });

  it("narrowing to two epics serialises both", () => {
    stubFetch();
    render(<EpicHeader slug="anton" epics={three} featureCount={0} filter={[]} />);
    fireEvent.click(screen.getByLabelText('Show "Three" on the board'));
    expect(push).toHaveBeenCalledWith("/projects/anton?epic=e1%2Ce2", { scroll: false });
  });

  it("narrowing to one epic pushes a URL carrying that epic id", () => {
    stubFetch();
    render(<EpicHeader slug="anton" epics={three} featureCount={0} filter={["e1", "e2"]} />);
    fireEvent.click(screen.getByLabelText('Show "Two" on the board'));
    expect(push).toHaveBeenCalledWith("/projects/anton?epic=e1", { scroll: false });
  });

  it("clearing the selection pushes the bare pathname", () => {
    stubFetch();
    render(<EpicHeader slug="anton" epics={three} featureCount={0} filter={["e1"]} />);
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(push).toHaveBeenCalledWith("/projects/anton", { scroll: false });
  });

  it("re-checking every epic collapses back to the all-epics default", () => {
    // The explicit every-epic list and the empty filter render different boards (only the empty
    // one keeps standalone work), so the URL must not linger on the equivalent-looking list.
    stubFetch();
    render(<EpicHeader slug="anton" epics={three} featureCount={0} filter={["e1", "e2"]} />);
    fireEvent.click(screen.getByLabelText('Show "Three" on the board'));
    expect(push).toHaveBeenCalledWith("/projects/anton", { scroll: false });
  });
});
