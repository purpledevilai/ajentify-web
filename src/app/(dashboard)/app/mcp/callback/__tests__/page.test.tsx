import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { ApiMcpConnection } from "@/types/api";
import type { McpPkcePayload } from "@/lib/mcp/connect";

// --- next/navigation -------------------------------------------------------
const router = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() };
let query = "code=auth_code_1&state=st_1";
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(query),
}));

// What the page that started the sign-in left behind.
let stashed: McpPkcePayload | null = null;
vi.mock("@/lib/mcp/connect", () => ({
  popMcpPkce: () => {
    const p = stashed;
    stashed = null;
    return p;
  },
}));

// --- API (the real store sits on top of this) ---------------------------------
const exchangeToken = vi.fn();
const createConnection = vi.fn();
const updateConnection = vi.fn();
vi.mock("@/lib/api/mcp-connections", () => ({
  mcpConnectionsApi: {
    token: (...a: unknown[]) => exchangeToken(...a),
    create: (...a: unknown[]) => createConnection(...a),
    update: (...a: unknown[]) => updateConnection(...a),
  },
}));

import McpCallbackPage from "../page";
import { useMcpConnectionsStore } from "@/lib/stores/mcp-connections-store";
import { useOrgStore } from "@/lib/stores/org-store";
import { ApiError } from "@/lib/api/errors";

const PKCE: McpPkcePayload = {
  verifier: "verifier_1",
  state: "st_1",
  name: "Tracker",
  mcpUrl: "https://mcp.tracker.example/mcp",
  tokenEndpoint: "https://auth.tracker.example/token",
  resource: "https://mcp.tracker.example/mcp",
  clientId: "cid_tracker",
  issuer: "https://auth.tracker.example",
  redirectUri: "https://app.example/app/mcp/callback",
};

const EXISTING: ApiMcpConnection = {
  mcp_connection_id: "m_tracker",
  org_id: "org_1",
  name: "Tracker",
  mcp_url: PKCE.mcpUrl,
  requires_auth: true,
  access_token: "at_dead",
  refresh_token: "rt_dead",
  token_endpoint: PKCE.tokenEndpoint,
  client_id: PKCE.clientId,
  issuer: PKCE.issuer,
  selected_tools: [{ name: "search_issues", description: "Search issues.", input_schema: {} }],
  created_at: 1,
  updated_at: 2,
} as ApiMcpConnection;

beforeEach(() => {
  for (const m of [router.push, router.replace, exchangeToken, createConnection, updateConnection]) {
    m.mockReset();
  }
  query = "code=auth_code_1&state=st_1";
  stashed = null;
  useMcpConnectionsStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "org_1" });
  exchangeToken.mockResolvedValue({ access_token: "at_new", refresh_token: "rt_new" });
});

describe("MCP OAuth callback", () => {
  it("a first sign-in creates the connection, with no tools selected yet", async () => {
    stashed = { ...PKCE };
    createConnection.mockResolvedValue({ ...EXISTING, mcp_connection_id: "m_new", selected_tools: [] });

    render(<McpCallbackPage />);

    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith("/app/mcp-connections/m_new?connected=1")
    );
    expect(exchangeToken).toHaveBeenCalledWith(
      expect.objectContaining({ grant_type: "authorization_code", code: "auth_code_1", code_verifier: "verifier_1" })
    );
    expect(createConnection).toHaveBeenCalledTimes(1);
    expect(createConnection.mock.calls[0][0]).toMatchObject({
      name: "Tracker",
      mcp_url: PKCE.mcpUrl,
      requires_auth: true,
      access_token: "at_new",
      refresh_token: "rt_new",
      selected_tools: [],
    });
    expect(updateConnection).not.toHaveBeenCalled();
  });

  it("a reconnect stores the new tokens on the same connection and creates nothing", async () => {
    stashed = { ...PKCE, mcpConnectionId: "m_tracker" };
    updateConnection.mockResolvedValue({ ...EXISTING, access_token: "at_new", refresh_token: "rt_new" });

    render(<McpCallbackPage />);

    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith("/app/mcp-connections/m_tracker?reconnected=1")
    );
    // A second connection here left the first one, still attached to its
    // agents, with tokens the server no longer accepts.
    expect(createConnection).not.toHaveBeenCalled();
    expect(updateConnection).toHaveBeenCalledTimes(1);
    expect(updateConnection).toHaveBeenCalledWith("m_tracker", {
      requires_auth: true,
      access_token: "at_new",
      refresh_token: "rt_new",
      token_endpoint: PKCE.tokenEndpoint,
      client_id: PKCE.clientId,
      issuer: PKCE.issuer,
    });
  });

  it("a reconnect leaves the selected tools, the name and the URL alone", async () => {
    stashed = { ...PKCE, mcpConnectionId: "m_tracker" };
    updateConnection.mockResolvedValue(EXISTING);

    render(<McpCallbackPage />);

    await waitFor(() => expect(updateConnection).toHaveBeenCalledTimes(1));
    const body = updateConnection.mock.calls[0][1] as Record<string, unknown>;
    for (const untouched of ["selected_tools", "name", "mcp_url"]) {
      expect(body, untouched).not.toHaveProperty(untouched);
    }
  });

  it("a reconnect without a refresh token clears the old one rather than keeping a dead one", async () => {
    stashed = { ...PKCE, mcpConnectionId: "m_tracker" };
    exchangeToken.mockResolvedValue({ access_token: "at_new" });
    updateConnection.mockResolvedValue(EXISTING);

    render(<McpCallbackPage />);

    await waitFor(() => expect(updateConnection).toHaveBeenCalledTimes(1));
    expect(updateConnection.mock.calls[0][1]).toMatchObject({ access_token: "at_new", refresh_token: null });
  });

  it("says so when the connection could not be renewed, and does not create one in its place", async () => {
    stashed = { ...PKCE, mcpConnectionId: "m_tracker" };
    // The connection was deleted while the user was at the provider.
    updateConnection.mockRejectedValue(new ApiError(404, { error: "MCP connection not found" }));

    render(<McpCallbackPage />);

    expect(await screen.findByText("Connection failed")).toBeInTheDocument();
    expect(screen.getByText("MCP connection not found")).toBeInTheDocument();
    expect(createConnection).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("refuses a callback whose state does not match the sign-in it started", async () => {
    stashed = { ...PKCE, state: "another_state", mcpConnectionId: "m_tracker" };

    render(<McpCallbackPage />);

    expect(await screen.findByText("Invalid OAuth callback")).toBeInTheDocument();
    expect(exchangeToken).not.toHaveBeenCalled();
    expect(createConnection).not.toHaveBeenCalled();
    expect(updateConnection).not.toHaveBeenCalled();
  });
});
