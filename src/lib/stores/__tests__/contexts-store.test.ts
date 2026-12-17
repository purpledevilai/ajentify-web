import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ApiContext, ApiOrgContextSummary } from "@/types/api";

const get = vi.fn();
const listOrg = vi.fn();
vi.mock("@/lib/api/contexts", () => ({
  contextsApi: {
    get: (...a: unknown[]) => get(...a),
    listOrg: (...a: unknown[]) => listOrg(...a),
  },
}));

import { useContextsStore } from "../contexts-store";
import { useOrgStore } from "../org-store";

function context(over: Partial<ApiContext> = {}): ApiContext {
  return {
    context_id: "ctx_1",
    agent_id: "agent_1",
    org_id: "o1",
    user_id: "key_1",
    client_id: "client_1",
    messages: [{ sender: "human", message: "hello" }],
    created_at: 1,
    updated_at: 2,
    ...over,
  };
}

function row(over: Partial<ApiOrgContextSummary> = {}): ApiOrgContextSummary {
  return {
    context_id: "ctx_1",
    agent_id: "agent_1",
    org_id: "o1",
    user_id: "key_1",
    owner_kind: "api_key",
    created_at: 1,
    updated_at: 2,
    ...over,
  };
}

beforeEach(() => {
  get.mockReset();
  listOrg.mockReset();
  useContextsStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
});

describe("contexts store total_cost", () => {
  it("keeps each row's total_cost as the list endpoint returned it", async () => {
    const rows = [
      row({ context_id: "a", total_cost: 0.0042 }),
      row({ context_id: "b", total_cost: null }),
      row({ context_id: "c" }),
    ];
    listOrg.mockResolvedValue({ contexts: rows, next_cursor: null });

    await useContextsStore.getState().load(true);

    expect(useContextsStore.getState().data).toEqual(rows);
  });

  it("carries total_cost onto the row built for an exact context_id filter", async () => {
    get.mockResolvedValue(context({ total_cost: 1.25 }));
    useContextsStore.getState().setFilters({ contextId: "ctx_1" });

    await useContextsStore.getState().load(true);

    expect(get).toHaveBeenCalledWith("ctx_1", false);
    expect(listOrg).not.toHaveBeenCalled();
    expect(useContextsStore.getState().data).toHaveLength(1);
    expect(useContextsStore.getState().data[0]).toMatchObject({
      context_id: "ctx_1",
      total_cost: 1.25,
    });
  });

  it("leaves that row's total_cost null when the context has none recorded", async () => {
    get.mockResolvedValue(context());
    useContextsStore.getState().setFilters({ contextId: "ctx_1" });

    await useContextsStore.getState().load(true);

    expect(useContextsStore.getState().data[0].total_cost).toBeNull();
  });
});

describe("contexts store title", () => {
  it("keeps each row's title as the list endpoint returned it (set, null or absent)", async () => {
    const rows = [
      row({ context_id: "a", title: "Booking a table for six" }),
      row({ context_id: "b", title: null }),
      row({ context_id: "c" }),
    ];
    listOrg.mockResolvedValue({ contexts: rows, next_cursor: null });

    await useContextsStore.getState().load(true);

    expect(useContextsStore.getState().data).toEqual(rows);
    expect(useContextsStore.getState().data[2]).not.toHaveProperty("title");
  });

  it("carries title onto the row built for an exact context_id filter", async () => {
    get.mockResolvedValue(
      context({ title: "Booking a table for six", summary: "Asked for Tuesday at 7pm." })
    );
    useContextsStore.getState().setFilters({ contextId: "ctx_1" });

    await useContextsStore.getState().load(true);

    expect(get).toHaveBeenCalledWith("ctx_1", false);
    expect(listOrg).not.toHaveBeenCalled();
    expect(useContextsStore.getState().data).toHaveLength(1);
    expect(useContextsStore.getState().data[0]).toMatchObject({
      context_id: "ctx_1",
      title: "Booking a table for six",
      // The last-message preview is still built from the messages.
      last_message_preview: "hello",
    });
  });

  it.each([
    ["has none (what the API on staging sends today)", context()],
    ["sends null", context({ title: null })],
  ])("leaves that row's title null when the context %s", async (_label, ctx) => {
    get.mockResolvedValue(ctx);
    useContextsStore.getState().setFilters({ contextId: "ctx_1" });

    await useContextsStore.getState().load(true);

    expect(useContextsStore.getState().data[0].title).toBeNull();
    expect(useContextsStore.getState().data[0].last_message_preview).toBe("hello");
  });
});
