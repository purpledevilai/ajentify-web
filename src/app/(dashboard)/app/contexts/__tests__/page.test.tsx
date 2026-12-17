import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ApiContext, ApiOrgContextSummary } from "@/types/api";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn() }),
}));

vi.mock("@ajentify/chat", () => ({
  useGetPageData: () => {},
  useDoPageAction: () => {},
}));

vi.mock("@/lib/stores/agents-store", () => ({
  useAgentsStore: (sel: (s: unknown) => unknown) =>
    sel({
      data: [{ agent_id: "ag1", agent_name: "Concierge" }],
      loading: false,
      ensureLoaded: vi.fn(),
    }),
}));

// The store is the real one; only the two endpoints it reads are stand-ins.
const get = vi.fn();
const listOrg = vi.fn();
vi.mock("@/lib/api/contexts", () => ({
  contextsApi: {
    get: (...a: unknown[]) => get(...a),
    listOrg: (...a: unknown[]) => listOrg(...a),
  },
}));

import ContextsPage from "../page";
import { useContextsStore } from "@/lib/stores/contexts-store";
import { useOrgStore } from "@/lib/stores/org-store";

function summary(over: Partial<ApiOrgContextSummary> = {}): ApiOrgContextSummary {
  return {
    context_id: "ctx_1",
    agent_id: "ag1",
    org_id: "o1",
    user_id: "key_1",
    owner_kind: "api_key",
    last_message_preview: "See you on Tuesday.",
    created_at: 1,
    updated_at: 2,
    ...over,
  };
}

/** Render the page with these rows from GET /org-contexts, and wait for them. */
async function renderWith(rows: ApiOrgContextSummary[]) {
  listOrg.mockResolvedValue({ contexts: rows, next_cursor: null });
  render(<ContextsPage />);
  await waitFor(() => expect(tableRows()).toHaveLength(rows.length));
}

/** The table's body rows, in order (each is a `role="button"` row). */
function tableRows(): HTMLElement[] {
  return screen
    .queryAllByRole("button")
    .filter((el) => el.tagName === "TR");
}

/** The "Last message" cell of a row: the fifth column. */
function previewCell(rowEl: HTMLElement): HTMLElement {
  const cell = rowEl.querySelectorAll("td")[4];
  return cell.querySelector("span") as HTMLElement;
}

beforeEach(() => {
  get.mockReset();
  listOrg.mockReset();
  push.mockReset();
  useContextsStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
});

describe("ContextsPage — the last-message cell", () => {
  it("is the fifth column, under the Last message heading", async () => {
    await renderWith([summary()]);
    const headings = screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(headings[4]).toBe("Last message");
  });

  it("shows the conversation's title, and keeps the last message as the hover text", async () => {
    await renderWith([summary({ title: "Booking a table for six" })]);

    const cell = previewCell(tableRows()[0]);
    expect(cell).toHaveTextContent("Booking a table for six");
    expect(cell.textContent).toBe("Booking a table for six");
    expect(cell).toHaveAttribute("title", "See you on Tuesday.");
    expect(within(tableRows()[0]).queryByText("See you on Tuesday.")).toBeNull();
  });

  it("trims the title it shows", async () => {
    await renderWith([summary({ title: "  Booking a table for six \n" })]);
    expect(previewCell(tableRows()[0]).textContent).toBe("Booking a table for six");
  });

  it("shows a title with no hover text when the row has no last message", async () => {
    await renderWith([summary({ title: "Booking a table for six", last_message_preview: null })]);

    const cell = previewCell(tableRows()[0]);
    expect(cell.textContent).toBe("Booking a table for six");
    expect(cell).not.toHaveAttribute("title");
  });

  it.each([
    ["absent (what the API on staging sends today)", {}],
    ["null", { title: null }],
    ["empty", { title: "" }],
    ["whitespace only", { title: " \n\t " }],
  ])("falls back to the last message when the title is %s", async (_label, over) => {
    await renderWith([summary(over)]);

    const cell = previewCell(tableRows()[0]);
    expect(cell.textContent).toBe("See you on Tuesday.");
    expect(cell).toHaveAttribute("title", "See you on Tuesday.");
  });

  it.each([
    ["absent", {}],
    ["null", { title: null }],
    ["whitespace only", { title: "   " }],
  ])("falls back to a dash when the title is %s and there is no last message", async (_label, over) => {
    await renderWith([summary({ last_message_preview: null, ...over })]);

    const cell = previewCell(tableRows()[0]);
    expect(cell.textContent).toBe("—");
    expect(cell).not.toHaveAttribute("title");
  });

  it("decides row by row, and a titled row still opens its context", async () => {
    await renderWith([
      summary({ context_id: "a", title: "Booking a table for six", last_message_preview: "First" }),
      summary({ context_id: "b", last_message_preview: "Second" }),
    ]);

    expect(tableRows().map((r) => previewCell(r).textContent)).toEqual([
      "Booking a table for six",
      "Second",
    ]);
    fireEvent.click(tableRows()[0]);
    expect(push).toHaveBeenCalledWith("/app/contexts/a");
  });
});

describe("ContextsPage — the row of an exact context id filter", () => {
  function context(over: Partial<ApiContext> = {}): ApiContext {
    return {
      context_id: "ctx_9",
      agent_id: "ag1",
      org_id: "o1",
      user_id: "key_1",
      messages: [{ sender: "human", message: "hello" }],
      created_at: 1,
      updated_at: 2,
      ...over,
    };
  }

  async function filterById(ctx: ApiContext) {
    get.mockResolvedValue(ctx);
    await renderWith([summary()]);
    fireEvent.change(screen.getByPlaceholderText("Exact context_id…"), {
      target: { value: "ctx_9" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(get).toHaveBeenCalledWith("ctx_9", false));
    await waitFor(() =>
      expect(within(tableRows()[0]).queryByText("See you on Tuesday.")).toBeNull()
    );
  }

  it("shows the title GET /context/{id} returned, with the last message on hover", async () => {
    await filterById(context({ title: "Booking a table for six" }));

    const cell = previewCell(tableRows()[0]);
    expect(cell.textContent).toBe("Booking a table for six");
    expect(cell).toHaveAttribute("title", "hello");
  });

  it("shows the last message when that response has no title", async () => {
    await filterById(context());

    const cell = previewCell(tableRows()[0]);
    expect(cell.textContent).toBe("hello");
    expect(cell).toHaveAttribute("title", "hello");
  });
});
