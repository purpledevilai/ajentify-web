import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import type { ApiAgent, ApiMcpConnection } from "@/types/api";

// --- next/navigation -------------------------------------------------------
const router = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useParams: () => ({ mcp_connection_id: "m_crm" }),
  useSearchParams: () => new URLSearchParams(""),
}));

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    success: (...a: unknown[]) => toastSuccess(...a),
    error: (...a: unknown[]) => toastError(...a),
  },
}));

// The page asks the MCP server for its live tool list; not under test here.
vi.mock("@/lib/mcp/connect", () => ({
  listMcpTools: async () => ({ tools: [] }),
  discoverMcp: vi.fn(),
  startMcpOAuth: vi.fn(),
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

import McpConnectionBuilderPage from "../page";
import { useMcpConnectionsStore } from "@/lib/stores/mcp-connections-store";
import { useAgentsStore } from "@/lib/stores/agents-store";
import { useAgentBuilderStore } from "@/lib/stores/agent-builder-store";
import { useToolsStore } from "@/lib/stores/tools-store";
import { usePdStore } from "@/lib/stores/parameter-definitions-store";
import { useModelsStore } from "@/lib/stores/models-store";
import { useOrgStore } from "@/lib/stores/org-store";

const CRM: ApiMcpConnection = {
  mcp_connection_id: "m_crm",
  org_id: "o1",
  name: "CRM server",
  mcp_url: "https://crm.example.com/mcp",
  requires_auth: false,
  selected_tools: [],
  created_at: 1_700_000_000,
  updated_at: 1_700_000_000,
};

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

const SUPPORT = agent("a_support", "Support bot", ["m_crm"]);
const OTHER = agent("a_other", "Other bot", []);

async function renderPage() {
  render(<McpConnectionBuilderPage />);
  await screen.findByRole("heading", { name: "CRM server" });
}

async function openDeleteDialog() {
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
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
  listConnections.mockResolvedValue({ mcp_connections: [CRM] });
  listAgents.mockResolvedValue({ agents: [SUPPORT, OTHER] });
});

describe("/app/mcp-connections/[id] — deleting the connection", () => {
  it("names the agents that use it, toasts the count and goes back to the list", async () => {
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().loaded).toBe(true));

    const dialog = await openDeleteDialog();
    expect(within(dialog).getByText("Delete this MCP connection?")).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      "It will be removed from 1 agent: Support bot. Its tools will no longer be available to that agent. This cannot be undone."
    );

    deleteConnection.mockResolvedValue({
      success: true,
      detached_agents: [{ agent_id: "a_support", agent_name: "Support bot" }],
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith('Deleted "CRM server" · removed from 1 agent')
    );
    expect(deleteConnection).toHaveBeenCalledWith("m_crm");
    expect(router.push).toHaveBeenCalledWith("/app/mcp-connections");
    expect(
      useAgentsStore.getState().data.find((a) => a.agent_id === "a_support")?.mcp_connections
    ).toEqual([]);
    // Still on screen until the navigation lands: the sentence must not flip
    // to "No agents use it." now that the cached agents have been patched.
    expect(dialog).toHaveTextContent("It will be removed from 1 agent: Support bot.");
  });

  it("says when no agents use it and leaves the count out of the toast", async () => {
    listAgents.mockResolvedValue({ agents: [OTHER] });
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().loaded).toBe(true));

    const dialog = await openDeleteDialog();
    expect(dialog).toHaveTextContent("No agents use it. This cannot be undone.");

    deleteConnection.mockResolvedValue({ success: true, detached_agents: [] });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Deleted "CRM server"'));
  });

  it("stays neutral when the agents list could not be loaded", async () => {
    listAgents.mockRejectedValue(new Error("boom"));
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().error).toBe("boom"));

    const dialog = await openDeleteDialog();
    expect(dialog).toHaveTextContent(
      "It will be removed from any agents that use it, and its tools will no longer be available to those agents. This cannot be undone."
    );
  });

  it("a failed delete shows the error, toasts nothing and stays on the page", async () => {
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().loaded).toBe(true));

    const dialog = await openDeleteDialog();
    deleteConnection.mockRejectedValue({ status: 500, body: { error: "Detach failed" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await screen.findByText("Detach failed")).toBeInTheDocument();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    expect(
      useAgentsStore.getState().data.find((a) => a.agent_id === "a_support")
    ).toBe(SUPPORT);
  });
});
