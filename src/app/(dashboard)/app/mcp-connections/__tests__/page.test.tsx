import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import type { ApiAgent, ApiMcpConnection } from "@/types/api";

// --- next/navigation -------------------------------------------------------
const router = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
}));

// --- Aj page hooks: keep the latest registration so tests can drive it ------
type PageData = { data: Record<string, unknown>; actions: Record<string, unknown> };
let getPageData: (() => PageData) | null = null;
let doPageAction: ((key: string, args: unknown) => Promise<unknown>) | null = null;
vi.mock("@ajentify/chat", () => ({
  useGetPageData: (fn: () => PageData) => {
    getPageData = fn;
  },
  useDoPageAction: (fn: (key: string, args: unknown) => Promise<unknown>) => {
    doPageAction = fn;
  },
}));

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    success: (...a: unknown[]) => toastSuccess(...a),
    error: (...a: unknown[]) => toastError(...a),
  },
}));

// --- API (the real stores sit on top of this) --------------------------------
const listConnections = vi.fn();
const deleteConnection = vi.fn();
const listAgents = vi.fn();
vi.mock("@/lib/api/mcp-connections", () => ({
  mcpConnectionsApi: {
    list: (...a: unknown[]) => listConnections(...a),
    delete: (...a: unknown[]) => deleteConnection(...a),
  },
}));
vi.mock("@/lib/api/agents", () => ({
  agentsApi: { list: (...a: unknown[]) => listAgents(...a) },
}));
vi.mock("@/lib/api/tools", () => ({
  toolsApi: { list: async () => ({ tools: [] }) },
}));
vi.mock("@/lib/api/parameter-definitions", () => ({
  pdApi: { list: async () => ({ parameter_definitions: [] }) },
}));
vi.mock("@/lib/api/models", () => ({
  modelsApi: { list: async () => ({ models: [] }) },
}));

import McpConnectionsPage from "../page";
import { useMcpConnectionsStore } from "@/lib/stores/mcp-connections-store";
import { useAgentsStore } from "@/lib/stores/agents-store";
import { useAgentBuilderStore } from "@/lib/stores/agent-builder-store";
import { useToolsStore } from "@/lib/stores/tools-store";
import { usePdStore } from "@/lib/stores/parameter-definitions-store";
import { useModelsStore } from "@/lib/stores/models-store";
import { useOrgStore } from "@/lib/stores/org-store";

function connection(mcp_connection_id: string, name: string): ApiMcpConnection {
  return {
    mcp_connection_id,
    org_id: "o1",
    name,
    mcp_url: `https://${mcp_connection_id}.example.com/mcp`,
    requires_auth: false,
    selected_tools: [],
    created_at: 1_700_000_000,
    updated_at: 1_700_000_000,
  };
}

function agent(agent_id: string, agent_name: string, mcp_connections: string[]): ApiAgent {
  return {
    agent_id,
    agent_name,
    agent_description: "",
    prompt: "",
    org_id: "o1",
    is_public: false,
    tools: [],
    mcp_connections,
    initialize_tool_id: null,
    created_at: 1,
    updated_at: 1,
  };
}

const CRM = connection("m_crm", "CRM server");
const DOCS = connection("m_docs", "Docs server");
const UNUSED = connection("m_unused", "Unused server");

const SUPPORT = agent("a_support", "Support bot", ["m_crm", "m_docs"]);
const SALES = agent("a_sales", "Sales bot", ["m_crm"]);
const OTHER = agent("a_other", "Other bot", []);

function detachedFrom(...agents: ApiAgent[]) {
  return {
    success: true,
    detached_agents: agents.map((a) => ({ agent_id: a.agent_id, agent_name: a.agent_name })),
  };
}

function rowOf(text: string): HTMLElement {
  const row = screen.getByText(text).closest("tr");
  if (!row) throw new Error(`no table row containing ${text}`);
  return row;
}

async function renderPage() {
  render(<McpConnectionsPage />);
  await waitFor(() => expect(useMcpConnectionsStore.getState().loaded).toBe(true));
  await screen.findByText("CRM server");
}

/** Bulk-selects the named connections and opens the Delete confirmation. */
async function openDeleteDialog(...names: string[]) {
  fireEvent.click(screen.getByRole("button", { name: "Bulk select" }));
  for (const name of names) {
    fireEvent.click(within(rowOf(name)).getByRole("checkbox", { name: "Select row" }));
  }
  fireEvent.click(screen.getByRole("button", { name: "Actions" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
  return screen.findByRole("dialog");
}

/** Runs a page action the way Aj's do_page_action does, and lets the page settle. */
async function pageAction(key: string, args: unknown = {}) {
  let result: unknown;
  await act(async () => {
    result = await doPageAction!(key, args);
  });
  return result as Record<string, unknown>;
}

const pageState = () => getPageData!().data;

beforeEach(() => {
  for (const m of [router.push, toastSuccess, toastError, listConnections, deleteConnection, listAgents]) {
    m.mockReset();
  }
  getPageData = null;
  doPageAction = null;
  for (const store of [useMcpConnectionsStore, useAgentsStore, useToolsStore, usePdStore, useModelsStore]) {
    store.getState().reset();
  }
  useAgentBuilderStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
  listConnections.mockResolvedValue({ mcp_connections: [CRM, DOCS, UNUSED] });
  listAgents.mockResolvedValue({ agents: [SUPPORT, SALES, OTHER] });
});

describe("/app/mcp-connections page — deleting a connection", () => {
  it("names the agents that use the connection, then reports how many it was removed from", async () => {
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().loaded).toBe(true));

    const dialog = await openDeleteDialog("CRM server");
    expect(within(dialog).getByText("Delete this MCP connection?")).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      "It will be removed from 2 agents: Support bot, Sales bot. Its tools will no longer be available to those agents. This cannot be undone."
    );
    expect(deleteConnection).not.toHaveBeenCalled();

    deleteConnection.mockResolvedValue(detachedFrom(SUPPORT, SALES));
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith('Deleted "CRM server" · removed from 2 agents')
    );
    expect(deleteConnection).toHaveBeenCalledWith("m_crm");
    expect(toastError).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByText("CRM server")).not.toBeInTheDocument();
    expect(screen.getByText("Docs server")).toBeInTheDocument();

    // The cached agents no longer carry the deleted id.
    const cached = useAgentsStore.getState().data;
    expect(cached.find((a) => a.agent_id === "a_support")?.mcp_connections).toEqual(["m_docs"]);
    expect(cached.find((a) => a.agent_id === "a_sales")?.mcp_connections).toEqual([]);
    expect(cached.find((a) => a.agent_id === "a_other")).toBe(OTHER);
  });

  it("says when no agents use the connection and leaves the count out of the toast", async () => {
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().loaded).toBe(true));

    const dialog = await openDeleteDialog("Unused server");
    expect(dialog).toHaveTextContent("No agents use it. This cannot be undone.");

    deleteConnection.mockResolvedValue({ success: true, detached_agents: [] });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Deleted "Unused server"'));
  });

  it("stays neutral when the agents list could not be loaded", async () => {
    listAgents.mockRejectedValue(new Error("boom"));
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().error).toBe("boom"));

    const dialog = await openDeleteDialog("CRM server");
    expect(dialog).toHaveTextContent(
      "It will be removed from any agents that use it, and its tools will no longer be available to those agents. This cannot be undone."
    );
  });

  it("bulk delete: lists the agents once and counts each detached agent once", async () => {
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().loaded).toBe(true));

    const dialog = await openDeleteDialog("CRM server", "Docs server");
    expect(within(dialog).getByText("Delete 2 MCP connections?")).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      "They will be removed from 2 agents: Support bot, Sales bot. Their tools will no longer be available to those agents. This cannot be undone."
    );

    deleteConnection.mockImplementation(async (id: string) =>
      id === "m_crm" ? detachedFrom(SUPPORT, SALES) : detachedFrom(SUPPORT)
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Deleted 2 connections · removed from 2 agents")
    );
    expect(
      useMcpConnectionsStore.getState().data.map((c) => c.mcp_connection_id)
    ).toEqual(["m_unused"]);
  });

  it("the Bulk select toggle is off until there is something to select", async () => {
    listConnections.mockResolvedValue({ mcp_connections: [] });
    render(<McpConnectionsPage />);
    await waitFor(() => expect(useMcpConnectionsStore.getState().loaded).toBe(true));

    expect(screen.getByRole("button", { name: "Bulk select" })).toBeDisabled();
  });
});

describe("/app/mcp-connections page — what Aj sees and can do", () => {
  it("gives the connections without tokens, the full URL or tool descriptions", async () => {
    const SIGNED_IN: ApiMcpConnection = {
      ...connection("m_tracker", "Tracker"),
      mcp_url: "https://mcp.tracker.example/pk_9b2e41/mcp?api_key=qk_51d0c3",
      requires_auth: true,
      access_token: "at_live_4f1c9d",
      refresh_token: "rt_live_77aa02",
      token_endpoint: "https://token.tracker.example/oauth/token",
      client_id: "cid_tracker",
      selected_tools: [
        { name: "search_issues", description: "Search issues by text.", input_schema: { type: "object" } },
      ],
      stage_id: "stage_prod",
      logical_name: "tracker",
    };
    listConnections.mockResolvedValue({ mcp_connections: [CRM, SIGNED_IN] });
    await renderPage();

    const state = pageState();
    expect(state).toMatchObject({
      page: "mcp_connections",
      loaded: true,
      load_error: null,
      mcp_connection_count: 2,
      search: "",
      open_dialog: null,
    });
    expect(state.mcp_connections).toEqual([
      {
        mcp_connection_id: "m_crm",
        name: "CRM server",
        mcp_host: "m_crm.example.com",
        requires_auth: false,
        selected_tool_count: 0,
        stage_id: null,
        logical_name: null,
        created_at: 1_700_000_000,
        updated_at: 1_700_000_000,
      },
      {
        mcp_connection_id: "m_tracker",
        name: "Tracker",
        mcp_host: "mcp.tracker.example",
        requires_auth: true,
        selected_tool_count: 1,
        stage_id: "stage_prod",
        logical_name: "tracker",
        created_at: 1_700_000_000,
        updated_at: 1_700_000_000,
      },
    ]);
    const text = JSON.stringify(getPageData!());
    for (const secret of ["at_live_4f1c9d", "rt_live_77aa02", "pk_9b2e41", "qk_51d0c3", "cid_tracker", "token.tracker.example"]) {
      expect(text, secret).not.toContain(secret);
    }
    // Aj creates and selects with its tools, not by opening the New page.
    expect(state.note).toContain("create_mcp_connection");
    expect(state.note).toContain("set_mcp_connection_tools");
    expect(state.note).toContain("nothing is deleted until the user clicks Delete");
    expect(Object.keys(getPageData!().actions)).toEqual(["set_search", "delete_mcp_connection"]);
  });

  it("caps the list at 50 and stays small", async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({
      ...connection(`m_${i}`, i === 0 ? "CRM server" : `Server number ${i}`),
      selected_tools: Array.from({ length: 40 }, (_, t) => ({
        name: `tool_${t}`,
        description: "x".repeat(400),
        input_schema: { type: "object" },
      })),
    }));
    listConnections.mockResolvedValue({ mcp_connections: many });
    await renderPage();

    const state = pageState();
    expect(state.mcp_connection_count).toBe(60);
    expect(state.mcp_connections).toHaveLength(50);
    expect(JSON.stringify(getPageData!()).length).toBeLessThan(16_000);
  });

  it("set_search filters the table and shows in the state", async () => {
    await renderPage();

    expect(await pageAction("set_search", { query: "docs" })).toEqual({ ok: true, query: "docs" });

    await waitFor(() => expect(screen.queryByText("CRM server")).not.toBeInTheDocument());
    expect(screen.getByText("Docs server")).toBeInTheDocument();
    expect(pageState().search).toBe("docs");

    expect(await pageAction("set_search", {})).toMatchObject({ ok: false, code: "invalid_arguments" });
    expect(pageState().search).toBe("docs");
  });

  it("delete_mcp_connection opens the confirmation and waits: the user's click deletes", async () => {
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().loaded).toBe(true));

    const result = await pageAction("delete_mcp_connection", { mcp_connection_id: "m_crm" });

    expect(result).toMatchObject({
      ok: true,
      status: "waiting_for_user",
      mcp_connection_id: "m_crm",
    });
    expect(result.user_action).toContain("clicks Delete");
    expect(deleteConnection).not.toHaveBeenCalled();

    // The same dialog the user gets from bulk select.
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Delete this MCP connection?")).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      "It will be removed from 2 agents: Support bot, Sales bot. Its tools will no longer be available to those agents. This cannot be undone."
    );
    expect(pageState().open_dialog).toEqual({
      kind: "confirm_delete_mcp_connection",
      mcp_connection_id: "m_crm",
      name: "CRM server",
      consequence:
        "It will be removed from 2 agents: Support bot, Sales bot. Its tools will no longer be available to those agents. This cannot be undone.",
      deleting: false,
      waiting_for: "the user to click Delete or Cancel in the dialog",
    });

    deleteConnection.mockResolvedValue(detachedFrom(SUPPORT, SALES));
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith('Deleted "CRM server" · removed from 2 agents')
    );
    expect(deleteConnection).toHaveBeenCalledWith("m_crm");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByText("CRM server")).not.toBeInTheDocument();
    expect(pageState().open_dialog).toBeNull();
    expect(pageState().mcp_connection_count).toBe(2);
  });

  it("delete_mcp_connection: Cancel keeps the connection and closes the dialog", async () => {
    await renderPage();

    await pageAction("delete_mcp_connection", { mcp_connection_id: "m_docs" });
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(deleteConnection).not.toHaveBeenCalled();
    expect(pageState().open_dialog).toBeNull();
    expect(screen.getByText("Docs server")).toBeInTheDocument();
  });

  it("delete_mcp_connection: a failed delete is toasted and the connection stays", async () => {
    await renderPage();

    await pageAction("delete_mcp_connection", { mcp_connection_id: "m_crm" });
    const dialog = await screen.findByRole("dialog");
    deleteConnection.mockRejectedValue({ status: 500, body: { error: "Detach failed" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Detach failed"));
    expect(toastSuccess).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText("CRM server")).toBeInTheDocument();
  });

  it("refuses an unknown id, missing arguments and an unknown action without opening anything", async () => {
    await renderPage();

    expect(await pageAction("delete_mcp_connection", { mcp_connection_id: "m_nope" })).toMatchObject({
      ok: false,
      code: "not_found",
    });
    expect(await pageAction("delete_mcp_connection", {})).toMatchObject({
      ok: false,
      code: "invalid_arguments",
    });
    expect(await pageAction("open_new_dialog")).toMatchObject({ ok: false, code: "unknown_action" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(pageState().open_dialog).toBeNull();
    expect(deleteConnection).not.toHaveBeenCalled();
  });
});
