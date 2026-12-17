import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { createContextsStore } from "@ajentify/chat";
import type { ApiHistoryContext } from "@/types/api";

import { HistoryRail } from "../history-rail";

const AGENT = { agent_id: "ag1", agent_name: "Concierge" };

function item(over: Partial<ApiHistoryContext> = {}): ApiHistoryContext {
  return {
    context_id: "ctx1",
    agent: AGENT,
    last_message: "See you on Tuesday.",
    created_at: 1,
    updated_at: 2,
    ...over,
  };
}

function renderRail(history: ApiHistoryContext[], onSelect = vi.fn()) {
  render(
    <HistoryRail
      history={history}
      loading={false}
      loaded
      error={null}
      currentContextId={null}
      onSelect={onSelect}
      onNewChat={vi.fn()}
      onDelete={vi.fn(async () => {})}
      onRetry={vi.fn()}
    />
  );
  return { onSelect };
}

/** The row's button: the agent's name, the time, and the preview line. */
const row = () => screen.getByRole("button", { name: /Concierge/ });
/** The preview line under the agent's name. */
const previewOf = (text: string) => screen.getByText(text);

describe("HistoryRail row — title", () => {
  it("shows the conversation's title in place of the last message", () => {
    renderRail([item({ title: "Booking a table for six", summary: "Asked for Tuesday at 7pm." })]);

    expect(row()).toHaveTextContent("Booking a table for six");
    expect(screen.queryByText("See you on Tuesday.")).toBeNull();
    // The agent's name and the time are still on the row.
    expect(row()).toHaveTextContent("Concierge");
  });

  it("trims the title it shows", () => {
    renderRail([item({ title: "  Booking a table for six \n" })]);
    expect(previewOf("Booking a table for six").textContent).toBe("Booking a table for six");
  });

  it("puts the summary on hover for a titled row", () => {
    renderRail([item({ title: "Booking a table for six", summary: " Asked for Tuesday at 7pm. " })]);
    expect(previewOf("Booking a table for six")).toHaveAttribute("title", "Asked for Tuesday at 7pm.");
  });

  it.each([
    ["absent", {}],
    ["null", { summary: null }],
    ["whitespace only", { summary: "   " }],
  ])("puts the last message on hover for a titled row whose summary is %s", (_label, over) => {
    renderRail([item({ title: "Booking a table for six", ...over })]);
    expect(previewOf("Booking a table for six")).toHaveAttribute("title", "See you on Tuesday.");
  });

  it("has no hover text for a titled row with no summary and no last message", () => {
    renderRail([item({ title: "Booking a table for six", last_message: "" })]);
    expect(previewOf("Booking a table for six")).not.toHaveAttribute("title");
  });

  it("still opens the conversation when a titled row is clicked", () => {
    const { onSelect } = renderRail([item({ title: "Booking a table for six" })]);
    fireEvent.click(row());
    expect(onSelect).toHaveBeenCalledWith("ctx1");
  });
});

describe("HistoryRail row — no title (what the API on staging sends today)", () => {
  it.each([
    ["absent", {}],
    ["null", { title: null }],
    ["empty", { title: "" }],
    ["whitespace only", { title: " \n\t " }],
  ])("falls back to the last message when the title is %s", (_label, over) => {
    // A summary without a title changes nothing either.
    renderRail([item({ summary: "Asked for Tuesday at 7pm.", ...over })]);

    const preview = previewOf("See you on Tuesday.");
    expect(row()).toContainElement(preview);
    // Exactly the row as it was: no hover text.
    expect(preview).not.toHaveAttribute("title");
    expect(screen.queryByText("Asked for Tuesday at 7pm.")).toBeNull();
  });

  it.each([
    ["absent", {}],
    ["null", { title: null }],
    ["whitespace only", { title: "   " }],
  ])("falls back to \"New conversation\" when the title is %s and there is no last message", (_label, over) => {
    renderRail([item({ last_message: "  ", ...over })]);

    const preview = previewOf("New conversation");
    expect(row()).toContainElement(preview);
    expect(preview).not.toHaveAttribute("title");
  });

  it("decides row by row", () => {
    renderRail([
      item({ context_id: "a", title: "Booking a table for six", last_message: "First last message" }),
      item({ context_id: "b", last_message: "Second last message" }),
      item({ context_id: "c", last_message: "" }),
    ]);

    expect(screen.getByText("Booking a table for six")).toBeInTheDocument();
    expect(screen.queryByText("First last message")).toBeNull();
    expect(screen.getByText("Second last message")).toBeInTheDocument();
    expect(screen.getByText("New conversation")).toBeInTheDocument();
  });
});

/**
 * `HistoryContext` in `@ajentify/chat` 0.11 has no `title` / `summary`. The
 * rail reads them off the rows `useContextHistory()` returns, which only
 * works because the SDK keeps the rows of `get_context_history` as they are.
 * This runs the SDK's own store (not a stand-in) to hold it to that.
 */
describe("@ajentify/chat history rows", () => {
  const rows: ApiHistoryContext[] = [
    item({ context_id: "a", title: "Booking a table for six", summary: "Asked for Tuesday at 7pm." }),
    item({ context_id: "b", title: null, summary: null }),
    item({ context_id: "c" }),
  ];

  it.each([
    ["the response body of GET /context-history", { contexts: rows }],
    ["a bare array (what the chat page's proxy returns)", rows],
  ])("keeps title and summary when the proxy resolves with %s", async (_label, resolved) => {
    const store = createContextsStore({ onProxy: async () => resolved, storage: null });

    await store.getState().loadHistory();

    expect(store.getState().history).toEqual(rows);
    renderRail(store.getState().history);
    expect(screen.getByText("Booking a table for six")).toHaveAttribute(
      "title",
      "Asked for Tuesday at 7pm."
    );
    expect(screen.getAllByText("See you on Tuesday.")).toHaveLength(2);
  });
});
