import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import type { ApiAgent, ApiMcpConnection } from "@/types/api";

// --- next/navigation -------------------------------------------------------
const router = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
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
    is_default_agent: false,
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

beforeEach(() => {
  for (const m of [router.push, toastSuccess, toastError, listConnections, deleteConnection, listAgents]) {
    m.mockReset();
  }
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
