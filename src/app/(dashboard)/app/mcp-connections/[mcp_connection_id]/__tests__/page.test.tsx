import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import type { ApiAgent, ApiMcpConnection, McpToolDef } from "@/types/api";

// --- next/navigation -------------------------------------------------------
const router = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useParams: () => ({ mcp_connection_id: "m_crm" }),
  useSearchParams: () => new URLSearchParams(""),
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

// The page asks the MCP server for its live tool list; empty unless a test says otherwise.
const listServerTools = vi.fn();
const startOAuth = vi.fn();
const discover = vi.fn();
vi.mock("@/lib/mcp/connect", () => ({
  listMcpTools: (...a: unknown[]) => listServerTools(...a),
  discoverMcp: (...a: unknown[]) => discover(...a),
  startMcpOAuth: (...a: unknown[]) => startOAuth(...a),
}));

// --- API (the real stores sit on top of this) --------------------------------
const listConnections = vi.fn();
const deleteConnection = vi.fn();
const updateConnection = vi.fn();
const listAgents = vi.fn();
vi.mock("@/lib/api/mcp-connections", () => ({
  mcpConnectionsApi: {
    list: (...a: unknown[]) => listConnections(...a),
    delete: (...a: unknown[]) => deleteConnection(...a),
    update: (...a: unknown[]) => updateConnection(...a),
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
import { createMcpToolHandlers } from "@/lib/aj/mcp-tools";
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
  for (const m of [
    router.push,
    toastSuccess,
    toastError,
    listConnections,
    deleteConnection,
    updateConnection,
    listAgents,
    listServerTools,
    startOAuth,
    discover,
  ]) {
    m.mockReset();
  }
  getPageData = null;
  doPageAction = null;
  listServerTools.mockResolvedValue({ tools: [], needs_reauth: false });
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

// --- Aj -----------------------------------------------------------------------

const SEARCH: McpToolDef = {
  name: "search_contacts",
  description: "Search contacts by name.",
  input_schema: { type: "object", properties: { query: { type: "string" } } },
};
const ADD: McpToolDef = {
  name: "add_contact",
  description: "Add a contact.",
  input_schema: { type: "object", properties: { name: { type: "string" } } },
};
const MERGE: McpToolDef = { name: "merge_contacts", description: null, input_schema: { type: "object" } };

// A signed-in connection whose URL carries a key: none of it may reach Aj.
const SIGNED_IN: ApiMcpConnection = {
  ...CRM,
  mcp_url: "https://crm.example.com/pk_9b2e41/mcp?api_key=qk_51d0c3",
  requires_auth: true,
  access_token: "at_live_4f1c9d",
  refresh_token: "rt_live_77aa02",
  token_endpoint: "https://token.crm.example/oauth/token",
  client_id: "cid_crm",
  selected_tools: [SEARCH],
};
const SECRETS = ["at_live_4f1c9d", "rt_live_77aa02", "pk_9b2e41", "qk_51d0c3", "cid_crm", "token.crm.example"];

function expectNoSecret(value: unknown) {
  const text = JSON.stringify(value);
  for (const secret of SECRETS) expect(text, secret).not.toContain(secret);
}

const toolSwitch = (name: string) => screen.getByRole("switch", { name: `Include ${name}` });

async function renderSignedIn() {
  listConnections.mockResolvedValue({ mcp_connections: [SIGNED_IN] });
  listServerTools.mockResolvedValue({ tools: [SEARCH, ADD, MERGE], needs_reauth: false });
  await renderPage();
  await screen.findByRole("switch", { name: "Include merge_contacts" });
}

describe("/app/mcp-connections/[id] — what Aj sees and can do", () => {
  it("gives the saved connection, the server's tools and what is selected, without credentials", async () => {
    await renderSignedIn();

    const state = pageState();
    expect(state).toMatchObject({
      page: "mcp_connection",
      mcp_connection: {
        mcp_connection_id: "m_crm",
        name: "CRM server",
        mcp_host: "crm.example.com",
        requires_auth: true,
        selected_tool_count: 1,
      },
      form: { name: "CRM server", mcp_host: "crm.example.com" },
      tool_count: 3,
      tools: [
        { name: "search_contacts", description: "Search contacts by name.", selected: true },
        { name: "add_contact", description: "Add a contact.", selected: false },
        { name: "merge_contacts", description: null, selected: false },
      ],
      tools_from: "server",
      selected: ["search_contacts"],
      saved_selected: ["search_contacts"],
      fetching_tools: false,
      needs_reauth: false,
      tools_error: null,
      has_unsaved_changes: false,
      saving: false,
      save_error: null,
      open_dialog: null,
    });
    expect(state.note).toContain("set_mcp_connection_tools");
    expect(Object.keys(getPageData!().actions)).toEqual(["delete_mcp_connection"]);
    expectNoSecret(getPageData!());
  });

  it("reports unsaved changes when the user flips a switch", async () => {
    await renderSignedIn();

    fireEvent.click(toolSwitch("add_contact"));

    expect(pageState()).toMatchObject({
      has_unsaved_changes: true,
      selected: ["search_contacts", "add_contact"],
      saved_selected: ["search_contacts"],
    });
  });

  it("says when the server refuses the stored sign-in and only the saved tools are known", async () => {
    listConnections.mockResolvedValue({ mcp_connections: [SIGNED_IN] });
    listServerTools.mockResolvedValue({ tools: [], needs_reauth: true });
    await renderPage();
    await screen.findByRole("button", { name: "Reconnect" });

    expect(pageState()).toMatchObject({
      needs_reauth: true,
      tools_from: "saved_selection",
      tool_count: 1,
      tools: [{ name: "search_contacts", selected: true }],
    });
    // Signing in again is the user's click: no action starts it.
    expect(Object.keys(getPageData!().actions)).toEqual(["delete_mcp_connection"]);
    expect(startOAuth).not.toHaveBeenCalled();
  });

  it("Reconnect signs this connection in again, so the callback renews it instead of saving another", async () => {
    listConnections.mockResolvedValue({ mcp_connections: [SIGNED_IN] });
    listServerTools.mockResolvedValue({ tools: [], needs_reauth: true });
    const discovery = { requires_auth: true, authorization_endpoint: "https://auth.example.com/authorize" };
    discover.mockResolvedValue(discovery);
    await renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Reconnect" }));

    await waitFor(() => expect(startOAuth).toHaveBeenCalledTimes(1));
    expect(discover).toHaveBeenCalledWith(SIGNED_IN.mcp_url);
    expect(startOAuth).toHaveBeenCalledWith({
      name: SIGNED_IN.name,
      mcpUrl: SIGNED_IN.mcp_url,
      discovery,
      // Without the id the sign-in used to create a second connection.
      mcpConnectionId: SIGNED_IN.mcp_connection_id,
    });
  });

  it("tells Aj that a reconnect keeps the connection, its tools and its agents", async () => {
    listConnections.mockResolvedValue({ mcp_connections: [SIGNED_IN] });
    listServerTools.mockResolvedValue({ tools: [], needs_reauth: true });
    await renderPage();
    await screen.findByRole("button", { name: "Reconnect" });

    const note = pageState().note as string;
    expect(note).toContain("the sign-in renews this same connection");
    expect(note).not.toMatch(/save a new connection|new mcp_connection_id/);
  });

  it("keeps the URL's key out of an error it passes on", async () => {
    listConnections.mockResolvedValue({ mcp_connections: [SIGNED_IN] });
    listServerTools.mockRejectedValue({
      status: 502,
      body: { error: `MCP server returned HTTP 500 for ${SIGNED_IN.mcp_url}` },
    });
    await renderPage();
    await waitFor(() => expect(pageState().tools_error).not.toBeNull());

    expect(pageState()).toMatchObject({
      tools_error: "MCP server returned HTTP 500 for crm.example.com",
      tools_from: "saved_selection",
    });
    expectNoSecret(getPageData!());
  });

  it("shows a selection that set_mcp_connection_tools saved while the page is open", async () => {
    await renderSignedIn();
    expect(toolSwitch("search_contacts")).toBeChecked();
    expect(toolSwitch("add_contact")).not.toBeChecked();
    // The user is half-way through renaming it.
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "CRM (renamed)" } });

    updateConnection.mockImplementation(async (_id: string, body: Partial<ApiMcpConnection>) => ({
      ...SIGNED_IN,
      ...body,
      updated_at: 1_700_000_500,
    }));
    const tools = createMcpToolHandlers({ navigateTo: vi.fn() });
    let result: unknown;
    await act(async () => {
      result = await tools.set_mcp_connection_tools(
        { mcp_connection_id: "m_crm", tool_names: ["add_contact", "merge_contacts"] },
        { toolCallId: "call_1", toolName: "set_mcp_connection_tools" }
      );
    });

    expect(result).toMatchObject({ ok: true });
    expect(updateConnection).toHaveBeenCalledWith("m_crm", { selected_tools: [ADD, MERGE] });
    await waitFor(() => expect(toolSwitch("add_contact")).toBeChecked());
    expect(toolSwitch("merge_contacts")).toBeChecked();
    expect(toolSwitch("search_contacts")).not.toBeChecked();
    expect(screen.getByText("2 tools currently exposed")).toBeInTheDocument();
    // The name the user was typing is still there, and still unsaved.
    expect(screen.getByLabelText("Name")).toHaveValue("CRM (renamed)");
    expect(pageState()).toMatchObject({
      mcp_connection: { selected_tool_count: 2, updated_at: 1_700_000_500 },
      selected: ["add_contact", "merge_contacts"],
      saved_selected: ["add_contact", "merge_contacts"],
      form: { name: "CRM (renamed)" },
      has_unsaved_changes: true,
    });
  });

  it("a selection saved by the tool leaves nothing unsaved when the user had changed nothing", async () => {
    await renderSignedIn();
    updateConnection.mockImplementation(async (_id: string, body: Partial<ApiMcpConnection>) => ({
      ...SIGNED_IN,
      ...body,
    }));
    const tools = createMcpToolHandlers({ navigateTo: vi.fn() });
    await act(async () => {
      await tools.set_mcp_connection_tools(
        { mcp_connection_id: "m_crm", tool_names: [] },
        { toolCallId: "call_1", toolName: "set_mcp_connection_tools" }
      );
    });

    await waitFor(() => expect(toolSwitch("search_contacts")).not.toBeChecked());
    expect(pageState()).toMatchObject({ selected: [], saved_selected: [], has_unsaved_changes: false });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("the user's own Save still works and ends with nothing unsaved", async () => {
    await renderSignedIn();
    fireEvent.click(toolSwitch("add_contact"));
    updateConnection.mockImplementation(async (_id: string, body: Partial<ApiMcpConnection>) => ({
      ...SIGNED_IN,
      ...body,
    }));

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(updateConnection).toHaveBeenCalledWith("m_crm", {
        name: "CRM server",
        mcp_url: SIGNED_IN.mcp_url,
        selected_tools: [SEARCH, ADD],
      })
    );
    await waitFor(() => expect(pageState().has_unsaved_changes).toBe(false));
    expect(toolSwitch("add_contact")).toBeChecked();
    expect(pageState()).toMatchObject({ saved_selected: ["search_contacts", "add_contact"] });
  });

  it("delete_mcp_connection opens the confirmation and waits: the user's click deletes", async () => {
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().loaded).toBe(true));

    const result = await pageAction("delete_mcp_connection", { mcp_connection_id: "m_crm" });

    expect(result).toMatchObject({ ok: true, status: "waiting_for_user", mcp_connection_id: "m_crm" });
    expect(deleteConnection).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Delete this MCP connection?")).toBeInTheDocument();
    expect(pageState().open_dialog).toEqual({
      kind: "confirm_delete_mcp_connection",
      mcp_connection_id: "m_crm",
      name: "CRM server",
      consequence:
        "It will be removed from 1 agent: Support bot. Its tools will no longer be available to that agent. This cannot be undone.",
      deleting: false,
      waiting_for: "the user to click Delete or Cancel in the dialog",
    });

    deleteConnection.mockResolvedValue({
      success: true,
      detached_agents: [{ agent_id: "a_support", agent_name: "Support bot" }],
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(deleteConnection).toHaveBeenCalledWith("m_crm"));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/app/mcp-connections"));
  });

  it("delete_mcp_connection: Cancel closes the dialog and open_dialog is null again", async () => {
    await renderPage();

    await pageAction("delete_mcp_connection", { mcp_connection_id: "m_crm" });
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(pageState().open_dialog).toBeNull();
    expect(deleteConnection).not.toHaveBeenCalled();
  });

  it("refuses another connection's id, missing arguments and unknown actions", async () => {
    await renderPage();

    const other = await pageAction("delete_mcp_connection", { mcp_connection_id: "m_docs" });
    expect(other).toMatchObject({ ok: false, code: "invalid_arguments" });
    expect(other.error).toContain("/app/mcp-connections/m_docs");
    expect(await pageAction("delete_mcp_connection", {})).toMatchObject({
      ok: false,
      code: "invalid_arguments",
    });
    expect(await pageAction("save")).toMatchObject({ ok: false, code: "unknown_action" });
    expect(await pageAction("reconnect")).toMatchObject({ ok: false, code: "unknown_action" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(startOAuth).not.toHaveBeenCalled();
  });

  it("says when the connection does not exist", async () => {
    listConnections.mockResolvedValue({ mcp_connections: [] });
    render(<McpConnectionBuilderPage />);
    await screen.findByText("MCP connection not found.");

    expect(pageState()).toMatchObject({
      page: "mcp_connection",
      mcp_connection_id: "m_crm",
      loading: false,
      not_found: true,
      open_dialog: null,
    });
    expect(getPageData!().actions).toEqual({});
    expect(await pageAction("delete_mcp_connection", { mcp_connection_id: "m_crm" })).toMatchObject({
      ok: false,
      code: "not_ready",
    });
  });
});
