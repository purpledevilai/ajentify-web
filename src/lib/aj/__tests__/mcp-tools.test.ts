import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ApiMcpConnection, McpToolDef } from "@/types/api";

const listConnections = vi.fn();
const createConnection = vi.fn();
const updateConnection = vi.fn();
const discover = vi.fn();
const listServerTools = vi.fn();
vi.mock("@/lib/api/mcp-connections", () => ({
  mcpConnectionsApi: {
    list: (...a: unknown[]) => listConnections(...a),
    create: (...a: unknown[]) => createConnection(...a),
    update: (...a: unknown[]) => updateConnection(...a),
    discover: (...a: unknown[]) => discover(...a),
    tools: (...a: unknown[]) => listServerTools(...a),
  },
}));

import fragment from "../manifest/mcp.json";
import {
  MCP_PAGE_MAX_TOOLS,
  MCP_TOOL_DESCRIPTION_MAX_CHARS,
  createMcpToolHandlers,
  toMcpConnectionPageSummary,
  toMcpPageTools,
  toMcpServerToolSummary,
  withoutMcpUrl,
} from "../mcp-tools";
import { ApiError } from "@/lib/api/errors";
import { useMcpConnectionsStore } from "@/lib/stores/mcp-connections-store";
import { useOrgStore } from "@/lib/stores/org-store";

const navigateTo = vi.fn();
const handlers = createMcpToolHandlers({ navigateTo });

/** Handlers ignore the SDK's call metadata; this keeps the calls short. */
const ctx = <T extends string>(toolName: T) => ({ toolCallId: "call_1", toolName });

const SEARCH: McpToolDef = {
  name: "search_issues",
  description: "Search issues by text.",
  input_schema: { type: "object", properties: { query: { type: "string" } } },
};
const CREATE: McpToolDef = {
  name: "create_issue",
  description: "Create an issue.",
  input_schema: { type: "object", properties: { title: { type: "string" } } },
  output_schema: { type: "object", properties: { id: { type: "string" } } },
};
const CLOSE: McpToolDef = { name: "close_issue", description: null, input_schema: { type: "object" } };
const OFFERED = [SEARCH, CREATE, CLOSE];

// Everything a result must never carry: the OAuth material of a row, and the
// parts of an MCP URL that can be a key.
const ACCESS_TOKEN = "at_live_4f1c9d";
const REFRESH_TOKEN = "rt_live_77aa02";
const URL_KEY = "pk_9b2e41";
const QUERY_KEY = "qk_51d0c3";
const KEYED_URL = `https://mcp.tracker.example/${URL_KEY}/mcp?api_key=${QUERY_KEY}`;
const SECRETS = [ACCESS_TOKEN, REFRESH_TOKEN, URL_KEY, QUERY_KEY, "cid_tracker", "token.tracker.example"];

function connection(over: Partial<ApiMcpConnection> = {}): ApiMcpConnection {
  return {
    mcp_connection_id: "m_tracker",
    org_id: "o1",
    name: "Tracker",
    mcp_url: KEYED_URL,
    requires_auth: true,
    access_token: ACCESS_TOKEN,
    refresh_token: REFRESH_TOKEN,
    token_endpoint: "https://token.tracker.example/oauth/token",
    client_id: "cid_tracker",
    issuer: "https://token.tracker.example",
    selected_tools: [SEARCH],
    created_at: 1_700_000_000,
    updated_at: 1_700_000_100,
    ...over,
  };
}

function expectNoSecret(result: unknown) {
  const text = JSON.stringify(result);
  for (const secret of SECRETS) expect(text, secret).not.toContain(secret);
  for (const field of ["access_token", "refresh_token", "token_endpoint", "client_id", "mcp_url"]) {
    expect(text, field).not.toContain(`"${field}"`);
  }
}

/** The API answering a create or update with the row it stored. */
function storesWhatItIsGiven() {
  createConnection.mockImplementation(async (body: Partial<ApiMcpConnection>) =>
    connection({ mcp_connection_id: "m_new", requires_auth: false, ...body })
  );
  updateConnection.mockImplementation(async (id: string, body: Partial<ApiMcpConnection>) => ({
    ...(useMcpConnectionsStore.getState().data.find((c) => c.mcp_connection_id === id) ??
      connection()),
    ...body,
    updated_at: 1_700_000_999,
  }));
}

beforeEach(() => {
  for (const mock of [
    listConnections,
    createConnection,
    updateConnection,
    discover,
    listServerTools,
    navigateTo,
  ]) {
    mock.mockReset();
  }
  useMcpConnectionsStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
  listConnections.mockResolvedValue({ mcp_connections: [connection()] });
  discover.mockResolvedValue({ requires_auth: false });
  listServerTools.mockResolvedValue({ tools: OFFERED, needs_reauth: false });
  storesWhatItIsGiven();
});

describe("create_mcp_connection", () => {
  const call = (args: Record<string, unknown>) =>
    handlers.create_mcp_connection(args as never, ctx("create_mcp_connection"));

  it("connects a server without sign-in at once, with every tool selected", async () => {
    const result = await call({ name: " Tracker ", mcp_url: ` ${KEYED_URL} `, tool_names: null });

    expect(discover).toHaveBeenCalledWith({ mcp_url: KEYED_URL });
    expect(listServerTools).toHaveBeenCalledWith({ mcp_url: KEYED_URL });
    // The full definitions are stored, schemas included.
    expect(createConnection).toHaveBeenCalledWith({
      name: "Tracker",
      mcp_url: KEYED_URL,
      requires_auth: false,
      selected_tools: OFFERED,
      org_id: "o1",
    });
    expect(result).toEqual({
      ok: true,
      mcp_connection: {
        mcp_connection_id: "m_new",
        name: "Tracker",
        mcp_host: "mcp.tracker.example",
        requires_auth: false,
        selected_tools: [
          { name: "search_issues", description: "Search issues by text." },
          { name: "create_issue", description: "Create an issue." },
          { name: "close_issue", description: null },
        ],
        stage_id: null,
        logical_name: null,
        created_at: 1_700_000_000,
        updated_at: 1_700_000_100,
      },
      available_tools: [
        { name: "search_issues", description: "Search issues by text." },
        { name: "create_issue", description: "Create an issue." },
        { name: "close_issue", description: null },
      ],
    });
    expectNoSecret(result);
    // The pages render from the store.
    expect(
      useMcpConnectionsStore.getState().data.map((c) => c.mcp_connection_id)
    ).toContain("m_new");
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it("selects only `tool_names`, in the server's order and once each", async () => {
    const result = await call({
      name: "Tracker",
      mcp_url: KEYED_URL,
      tool_names: ["close_issue", "search_issues", "close_issue"],
    });

    expect(createConnection.mock.calls[0][0].selected_tools).toEqual([SEARCH, CLOSE]);
    expect(result).toMatchObject({ ok: true });
    expect((result as { available_tools: unknown[] }).available_tools).toHaveLength(3);
  });

  it("treats a left-out `tool_names` (absent, null, \"\") as every tool, and an empty list as none", async () => {
    for (const tool_names of [undefined, null, ""]) {
      createConnection.mockClear();
      await call({ name: "Tracker", mcp_url: KEYED_URL, tool_names });
      expect(createConnection.mock.calls[0][0].selected_tools, String(tool_names)).toEqual(OFFERED);
    }
    createConnection.mockClear();
    const none = await call({ name: "Tracker", mcp_url: KEYED_URL, tool_names: [] });
    expect(createConnection.mock.calls[0][0].selected_tools).toEqual([]);
    expect(none).toMatchObject({ ok: true, mcp_connection: { selected_tools: [] } });
  });

  it("refuses a tool name the server does not offer, lists the ones it does and creates nothing", async () => {
    const result = await call({
      name: "Tracker",
      mcp_url: KEYED_URL,
      tool_names: ["search_issues", "delete_everything"],
    });

    expect(result).toEqual({
      ok: false,
      code: "invalid_arguments",
      error:
        "the MCP server at mcp.tracker.example has no tool named 'delete_everything'; nothing was created. It offers: 'search_issues', 'create_issue', 'close_issue'.",
    });
    expect(createConnection).not.toHaveBeenCalled();
  });

  it("hands a server that requires sign-in to the user: opens the New page filled in and waits", async () => {
    discover.mockResolvedValue({
      requires_auth: true,
      authorization_endpoint: "https://token.tracker.example/authorize",
      token_endpoint: "https://token.tracker.example/oauth/token",
      client_id: "cid_tracker",
    });

    const result = await call({ name: "Tracker & Co", mcp_url: KEYED_URL });

    expect(navigateTo).toHaveBeenCalledTimes(1);
    const target = new URL(navigateTo.mock.calls[0][0], "https://app.example");
    expect(target.pathname).toBe("/app/mcp-connections/new");
    expect(target.searchParams.get("name")).toBe("Tracker & Co");
    expect(target.searchParams.get("mcp_url")).toBe(KEYED_URL);

    expect(result).toMatchObject({
      ok: true,
      status: "waiting_for_user",
      requires_auth: true,
      name: "Tracker & Co",
      mcp_host: "mcp.tracker.example",
      opened_page: "/app/mcp-connections/new",
    });
    const waiting = result as { user_action: string; then: string };
    expect(waiting.user_action).toContain("clicks Connect");
    expect(waiting.user_action).toContain("nothing is created yet");
    expect(waiting.then).toContain("list_mcp_connections");
    expect(waiting.then).toContain("set_mcp_connection_tools");
    expect(waiting.then).not.toContain("were not applied");
    expectNoSecret(result);
    // Nothing is created and the sign-in is not started from here.
    expect(listServerTools).not.toHaveBeenCalled();
    expect(createConnection).not.toHaveBeenCalled();
  });

  it("says that `tool_names` were not applied when the server requires sign-in", async () => {
    discover.mockResolvedValue({ requires_auth: true });
    const result = await call({ name: "Tracker", mcp_url: KEYED_URL, tool_names: ["search_issues"] });
    expect((result as { then: string }).then).toContain("The `tool_names` given here were not applied.");
  });

  it("returns a failed discovery as a failure, without the URL's key", async () => {
    discover.mockRejectedValue(
      new ApiError(500, {
        error: `HTTPSConnectionPool(host='mcp.tracker.example', port=443): Max retries exceeded with url: /${URL_KEY}/mcp?api_key=${QUERY_KEY}`,
      })
    );

    const result = await call({ name: "Tracker", mcp_url: KEYED_URL });

    expect(result).toMatchObject({ ok: false, code: "request_failed" });
    expect((result as { error: string }).error).toContain(
      "could not reach the MCP server at mcp.tracker.example"
    );
    expect((result as { error: string }).error).toContain("nothing was created");
    expectNoSecret(result);
    expect(createConnection).not.toHaveBeenCalled();
  });

  it("returns a failed tool listing as a failure and creates nothing", async () => {
    listServerTools.mockRejectedValue(
      new ApiError(502, { error: `MCP server returned HTTP 500 for ${KEYED_URL}` })
    );

    const result = await call({ name: "Tracker", mcp_url: KEYED_URL });

    expect(result).toMatchObject({ ok: false, code: "request_failed" });
    expect((result as { error: string }).error).toContain("MCP server returned HTTP 500 for mcp.tracker.example");
    expectNoSecret(result);
    expect(createConnection).not.toHaveBeenCalled();
  });

  it("fails when a server without OAuth still refuses to list its tools", async () => {
    listServerTools.mockResolvedValue({ tools: [], needs_reauth: true });

    const result = await call({ name: "Tracker", mcp_url: KEYED_URL });

    expect(result).toMatchObject({ ok: false, code: "needs_auth" });
    expect((result as { error: string }).error).toContain("do not ask for it in the chat");
    expect(createConnection).not.toHaveBeenCalled();
  });

  it("returns the API's refusal to create as a failure", async () => {
    createConnection.mockRejectedValue(new ApiError(400, { error: "name is too long" }));

    const result = await call({ name: "Tracker", mcp_url: KEYED_URL });

    expect(result).toEqual({
      ok: false,
      code: "rejected",
      error: "could not create the MCP connection: name is too long",
    });
  });

  it("refuses missing and malformed arguments before asking the server anything", async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ mcp_url: KEYED_URL }, "missing `name`"],
      [{ name: null, mcp_url: KEYED_URL }, "missing `name`"],
      [{ name: "   ", mcp_url: KEYED_URL }, "missing `name`"],
      [{ name: "Tracker" }, "missing `mcp_url`"],
      [{ name: "Tracker", mcp_url: "" }, "missing `mcp_url`"],
      [{ name: "Tracker", mcp_url: "mcp.tracker.example/mcp" }, "not a URL that starts with https://"],
      [{ name: "Tracker", mcp_url: "javascript:alert(1)" }, "not a URL that starts with https://"],
      [{ name: "Tracker", mcp_url: KEYED_URL, tool_names: "search_issues" }, "must be a list of tool names"],
      [{ name: "Tracker", mcp_url: KEYED_URL, tool_names: { a: 1 } }, "must be a list of tool names"],
    ];
    for (const [args, message] of cases) {
      const result = await call(args);
      expect(result, message).toMatchObject({ ok: false, code: "invalid_arguments" });
      expect((result as { error: string }).error).toContain(message);
    }
    expect(await handlers.create_mcp_connection(undefined as never, ctx("create_mcp_connection"))).toMatchObject({
      ok: false,
      code: "invalid_arguments",
    });
    expect(discover).not.toHaveBeenCalled();
    expect(createConnection).not.toHaveBeenCalled();
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it("fails without an active organization", async () => {
    useOrgStore.setState({ activeOrgId: null });
    expect(await call({ name: "Tracker", mcp_url: KEYED_URL })).toEqual({
      ok: false,
      code: "no_organization",
      error: "no organization is active in the dashboard; the user opens one on /app.",
    });
    expect(discover).not.toHaveBeenCalled();
  });

  it("returns a failure instead of throwing when something unexpected breaks", async () => {
    discover.mockResolvedValue({ requires_auth: true });
    navigateTo.mockImplementation(() => {
      throw new Error("router is gone");
    });
    const result = await call({ name: "Tracker", mcp_url: KEYED_URL });
    expect(result).toMatchObject({ ok: false, code: "unexpected_error" });
    expect((result as { error: string }).error).toContain("router is gone");
    expect(createConnection).not.toHaveBeenCalled();
  });
});

describe("list_mcp_server_tools", () => {
  const call = (args: Record<string, unknown>) =>
    handlers.list_mcp_server_tools(args as never, ctx("list_mcp_server_tools"));

  it("returns what the server offers now and what is selected", async () => {
    const result = await call({ mcp_connection_id: " m_tracker " });

    // With the connection id the API uses, and refreshes, the stored token.
    expect(listServerTools).toHaveBeenCalledWith({
      mcp_url: KEYED_URL,
      mcp_connection_id: "m_tracker",
    });
    expect(result).toEqual({
      ok: true,
      mcp_connection_id: "m_tracker",
      selected: ["search_issues"],
      available_tools: [
        { name: "search_issues", description: "Search issues by text." },
        { name: "create_issue", description: "Create an issue." },
        { name: "close_issue", description: null },
      ],
      needs_reauth: false,
    });
    expectNoSecret(result);
  });

  it("shortens long descriptions and leaves the schemas out", async () => {
    const long = `${"Finds things. ".repeat(60)}`;
    listServerTools.mockResolvedValue({
      tools: [{ ...SEARCH, description: long }],
      needs_reauth: false,
    });

    const result = await call({ mcp_connection_id: "m_tracker" });

    const [tool] = (result as { available_tools: Array<{ name: string; description: string }> })
      .available_tools;
    expect(Object.keys(tool)).toEqual(["name", "description"]);
    expect(tool.description.length).toBeLessThanOrEqual(MCP_TOOL_DESCRIPTION_MAX_CHARS);
    expect(tool.description.endsWith("…")).toBe(true);
  });

  it("says that the user reconnects on the connection's page when the sign-in is refused", async () => {
    listServerTools.mockResolvedValue({ tools: [], needs_reauth: true });

    const result = await call({ mcp_connection_id: "m_tracker" });

    expect(result).toMatchObject({
      ok: true,
      mcp_connection_id: "m_tracker",
      selected: ["search_issues"],
      // The live list is unknown: only the saved selection can be given.
      available_tools: [{ name: "search_issues", description: "Search issues by text." }],
      needs_reauth: true,
    });
    const note = (result as { note: string }).note;
    expect(note).toContain("/app/mcp-connections/m_tracker");
    expect(note).toContain("Reconnect");
    // The sign-in renews the connection in place: nothing new to go and find.
    expect(note).toContain("renews this same connection");
    expect(note).toContain("list_mcp_server_tools");
    expect(note).not.toMatch(/new mcp_connection_id|list_mcp_connections/);
    expectNoSecret(result);
  });

  it("returns a failed request to the server as a failure, without the URL's key", async () => {
    listServerTools.mockRejectedValue(
      new ApiError(502, { error: `MCP server error at ${KEYED_URL}: boom` })
    );

    const result = await call({ mcp_connection_id: "m_tracker" });

    expect(result).toEqual({
      ok: false,
      code: "request_failed",
      error:
        "could not read the tool list of the MCP server at mcp.tracker.example: MCP server error at mcp.tracker.example: boom",
    });
  });

  it("refuses a missing id", async () => {
    for (const args of [{}, { mcp_connection_id: null }, { mcp_connection_id: "" }]) {
      const result = await call(args);
      expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
      expect((result as { error: string }).error).toContain("list_mcp_connections");
    }
    expect(listServerTools).not.toHaveBeenCalled();
  });

  it("says when no connection of the active organization has the id", async () => {
    const result = await call({ mcp_connection_id: "m_elsewhere" });

    expect(result).toEqual({
      ok: false,
      code: "not_found",
      error:
        "no MCP connection with id 'm_elsewhere' is in the active organization; list_mcp_connections returns the ids.",
    });
    expect(listConnections).toHaveBeenCalledWith("o1");
    expect(listServerTools).not.toHaveBeenCalled();
  });

  it("reloads a cached list once before saying the id does not exist", async () => {
    await useMcpConnectionsStore.getState().ensureLoaded();
    // Saved by a sign-in after the list was cached.
    listConnections.mockResolvedValue({
      mcp_connections: [connection(), connection({ mcp_connection_id: "m_fresh", selected_tools: [] })],
    });

    const result = await call({ mcp_connection_id: "m_fresh" });

    expect(listConnections).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ ok: true, mcp_connection_id: "m_fresh", selected: [] });
  });

  it("returns a failure when the organization's connections cannot be loaded", async () => {
    listConnections.mockRejectedValue(new ApiError(403, { error: "Forbidden" }));

    expect(await call({ mcp_connection_id: "m_tracker" })).toEqual({
      ok: false,
      code: "no_access",
      error: "could not load the organization's MCP connections: Forbidden",
    });
  });

  it("fails without an active organization", async () => {
    useOrgStore.setState({ activeOrgId: null });
    expect(await call({ mcp_connection_id: "m_tracker" })).toMatchObject({
      ok: false,
      code: "no_organization",
    });
    expect(listConnections).not.toHaveBeenCalled();
  });
});

describe("set_mcp_connection_tools", () => {
  const call = (args: Record<string, unknown>) =>
    handlers.set_mcp_connection_tools(args as never, ctx("set_mcp_connection_tools"));

  it("replaces the selection with the server's full definitions and updates the store", async () => {
    const result = await call({
      mcp_connection_id: "m_tracker",
      tool_names: ["close_issue", "create_issue", "create_issue"],
    });

    // Only the selection is sent: name, URL and tokens stay as they are.
    expect(updateConnection).toHaveBeenCalledWith("m_tracker", {
      selected_tools: [CREATE, CLOSE],
    });
    expect(result).toEqual({
      ok: true,
      mcp_connection: {
        mcp_connection_id: "m_tracker",
        name: "Tracker",
        mcp_host: "mcp.tracker.example",
        requires_auth: true,
        selected_tools: [
          { name: "create_issue", description: "Create an issue." },
          { name: "close_issue", description: null },
        ],
        stage_id: null,
        logical_name: null,
        created_at: 1_700_000_000,
        updated_at: 1_700_000_999,
      },
    });
    expectNoSecret(result);
    expect(
      useMcpConnectionsStore
        .getState()
        .data.find((c) => c.mcp_connection_id === "m_tracker")
        ?.selected_tools.map((t) => t.name)
    ).toEqual(["create_issue", "close_issue"]);
  });

  it("deselects every tool with an empty list", async () => {
    const result = await call({ mcp_connection_id: "m_tracker", tool_names: [] });

    expect(updateConnection).toHaveBeenCalledWith("m_tracker", { selected_tools: [] });
    expect(result).toMatchObject({ ok: true, mcp_connection: { selected_tools: [] } });
  });

  it("refuses a name the server does not offer, lists the ones it does and changes nothing", async () => {
    const result = await call({
      mcp_connection_id: "m_tracker",
      tool_names: ["search_issues", "drop_table"],
    });

    expect(result).toEqual({
      ok: false,
      code: "invalid_arguments",
      error:
        "the server of this connection has no tool named 'drop_table'; nothing was changed. It offers: 'search_issues', 'create_issue', 'close_issue'.",
    });
    expect(updateConnection).not.toHaveBeenCalled();
  });

  it("refuses a missing id and a missing or malformed `tool_names`", async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ tool_names: ["search_issues"] }, "missing `mcp_connection_id`"],
      [{ mcp_connection_id: null, tool_names: ["search_issues"] }, "missing `mcp_connection_id`"],
      [{ mcp_connection_id: "m_tracker" }, "needs `tool_names`"],
      [{ mcp_connection_id: "m_tracker", tool_names: null }, "needs `tool_names`"],
      [{ mcp_connection_id: "m_tracker", tool_names: "" }, "needs `tool_names`"],
      [{ mcp_connection_id: "m_tracker", tool_names: "search_issues" }, "needs `tool_names`"],
    ];
    for (const [args, message] of cases) {
      const result = await call(args);
      expect(result, message).toMatchObject({ ok: false, code: "invalid_arguments" });
      expect((result as { error: string }).error).toContain(message);
    }
    expect(listServerTools).not.toHaveBeenCalled();
    expect(updateConnection).not.toHaveBeenCalled();
  });

  it("says when no connection of the active organization has the id", async () => {
    expect(await call({ mcp_connection_id: "m_elsewhere", tool_names: [] })).toMatchObject({
      ok: false,
      code: "not_found",
    });
    expect(updateConnection).not.toHaveBeenCalled();
  });

  it("returns the API's refusal to save as a failure, without the URL's key", async () => {
    updateConnection.mockRejectedValue(
      new ApiError(409, { error: `connection ${KEYED_URL} changed meanwhile` })
    );

    const result = await call({ mcp_connection_id: "m_tracker", tool_names: ["search_issues"] });

    expect(result).toEqual({
      ok: false,
      code: "conflict",
      error:
        "could not save the connection's tool selection: connection mcp.tracker.example changed meanwhile",
    });
  });

  describe("when the server refuses the stored sign-in", () => {
    beforeEach(() => {
      listConnections.mockResolvedValue({
        mcp_connections: [connection({ selected_tools: [SEARCH, CREATE] })],
      });
      listServerTools.mockResolvedValue({ tools: [], needs_reauth: true });
    });

    it("can still narrow the saved selection, as the connection's page can", async () => {
      const result = await call({ mcp_connection_id: "m_tracker", tool_names: ["create_issue"] });

      expect(updateConnection).toHaveBeenCalledWith("m_tracker", { selected_tools: [CREATE] });
      expect(result).toMatchObject({ ok: true });
      expect((result as { note: string }).note).toContain("could not be read");
    });

    it("cannot add a tool, and sends the user to reconnect", async () => {
      const result = await call({
        mcp_connection_id: "m_tracker",
        tool_names: ["create_issue", "close_issue"],
      });

      expect(result).toMatchObject({ ok: false, code: "needs_reauth" });
      const error = (result as { error: string }).error;
      expect(error).toContain("'close_issue'");
      expect(error).toContain("nothing was changed");
      expect(error).toContain("'search_issues', 'create_issue'");
      expect(error).toContain("/app/mcp-connections/m_tracker");
      expect(updateConnection).not.toHaveBeenCalled();
    });
  });

  describe("when the server's tool list cannot be read", () => {
    beforeEach(() => {
      listServerTools.mockRejectedValue(new ApiError(502, { error: "MCP server returned HTTP 503" }));
    });

    it("can still deselect a saved tool", async () => {
      const result = await call({ mcp_connection_id: "m_tracker", tool_names: [] });

      expect(updateConnection).toHaveBeenCalledWith("m_tracker", { selected_tools: [] });
      expect(result).toMatchObject({ ok: true });
    });

    it("cannot add a tool and returns the request's failure", async () => {
      const result = await call({ mcp_connection_id: "m_tracker", tool_names: ["close_issue"] });

      expect(result).toMatchObject({ ok: false, code: "request_failed" });
      const error = (result as { error: string }).error;
      expect(error).toContain("MCP server returned HTTP 503");
      expect(error).toContain("nothing was changed");
      expect(error).toContain("'search_issues'");
      expect(updateConnection).not.toHaveBeenCalled();
    });
  });

  it("changes a stage-managed connection like the page does, and says the next deploy undoes it", async () => {
    listConnections.mockResolvedValue({
      mcp_connections: [connection({ stage_id: "stage_prod", logical_name: "tracker" })],
    });

    const result = await call({ mcp_connection_id: "m_tracker", tool_names: ["create_issue"] });

    expect(updateConnection).toHaveBeenCalledWith("m_tracker", { selected_tools: [CREATE] });
    expect(result).toMatchObject({
      ok: true,
      mcp_connection: { stage_id: "stage_prod", logical_name: "tracker" },
    });
    const note = (result as { note: string }).note;
    expect(note).toContain("managed by stage stage_prod as 'tracker'");
    expect(note).toContain("next deploy");
  });

  it("fails without an active organization", async () => {
    useOrgStore.setState({ activeOrgId: null });
    expect(await call({ mcp_connection_id: "m_tracker", tool_names: [] })).toMatchObject({
      ok: false,
      code: "no_organization",
    });
    expect(updateConnection).not.toHaveBeenCalled();
  });
});

describe("withoutMcpUrl", () => {
  it("keeps the host and removes the URL, its path, its query and its user", () => {
    const url = "https://user:pw_secret@mcp.example.com/k/abc123/mcp?key=q_secret";
    expect(withoutMcpUrl(`GET ${url} failed`, url)).toBe("GET mcp.example.com failed");
    expect(withoutMcpUrl("retries exceeded with url: /k/abc123/mcp?key=q_secret", url)).toBe(
      "retries exceeded with url: [removed]"
    );
    expect(withoutMcpUrl("path /k/abc123/mcp, query ?key=q_secret, auth user:pw_secret", url)).toBe(
      "path [removed], query [removed], auth [removed]"
    );
  });

  it("leaves other text alone, also for a URL with no path", () => {
    expect(withoutMcpUrl("a/b and c", "https://mcp.example.com")).toBe("a/b and c");
    expect(withoutMcpUrl("no url here", "")).toBe("no url here");
    expect(withoutMcpUrl("saw not-a-url once", "not-a-url")).toBe("saw [MCP server] once");
  });
});

describe("what the MCP pages show Aj", () => {
  it("gives a connection without credentials, URL or tool descriptions", () => {
    const row = toMcpConnectionPageSummary(connection({ selected_tools: [SEARCH, CREATE] }));
    expect(row).toEqual({
      mcp_connection_id: "m_tracker",
      name: "Tracker",
      mcp_host: "mcp.tracker.example",
      requires_auth: true,
      selected_tool_count: 2,
      stage_id: null,
      logical_name: null,
      created_at: 1_700_000_000,
      updated_at: 1_700_000_100,
    });
    expectNoSecret(row);
  });

  it("caps a tool list and marks what is selected", () => {
    const many = Array.from({ length: MCP_PAGE_MAX_TOOLS + 5 }, (_, i) => ({
      name: `tool_${i}`,
      description: "x".repeat(500),
      input_schema: { type: "object" },
    }));
    const state = toMcpPageTools(many, ["tool_1"]);
    expect(state.tool_count).toBe(MCP_PAGE_MAX_TOOLS + 5);
    expect(state.tools).toHaveLength(MCP_PAGE_MAX_TOOLS);
    expect(state.tools_truncated).toBe(true);
    expect(state.tools[1]).toMatchObject({ name: "tool_1", selected: true });
    expect(state.tools[0].selected).toBe(false);
    expect(JSON.stringify(state).length).toBeLessThan(12_000);

    expect(toMcpPageTools([SEARCH], [])).toEqual({
      tool_count: 1,
      tools: [{ name: "search_issues", description: "Search issues by text.", selected: false }],
    });
    expect(toMcpServerToolSummary({ name: "bare" })).toEqual({ name: "bare", description: null });
  });
});

// --- The manifest fragment -------------------------------------------------------

interface FragmentTool {
  name: string;
  description: string;
  input_schema: {
    type: string;
    properties: Record<string, { type: string | string[]; description: string }>;
    required: string[];
    additionalProperties: boolean;
  };
  is_client_side_tool: boolean;
}
const tools = fragment.tools as Record<string, FragmentTool>;

/** The argument names a handler reads from the object it is called with. */
async function argumentsRead(name: keyof typeof handlers): Promise<string[]> {
  const read = new Set<string>();
  const args = new Proxy(
    {},
    {
      get: (_target, key) => {
        if (typeof key === "string") read.add(key);
        return undefined;
      },
    }
  );
  await (handlers[name] as (a: unknown, c: unknown) => Promise<unknown>)(args, ctx(name));
  return [...read];
}

describe("MCP manifest fragment", () => {
  it("declares exactly the tools that have a handler", () => {
    expect(Object.keys(tools).sort()).toEqual(Object.keys(handlers).sort());
  });

  it("declares exactly the arguments each handler reads", async () => {
    for (const name of Object.keys(handlers) as Array<keyof typeof handlers>) {
      expect(await argumentsRead(name), name).toEqual(Object.keys(tools[name].input_schema.properties));
    }
  });

  it("follows the schema rules of ajentify.json", () => {
    for (const [id, tool] of Object.entries(tools)) {
      expect(tool.name, id).toBe(id);
      expect(tool.description.length, id).toBeGreaterThan(40);
      expect(tool.is_client_side_tool, id).toBe(true);
      const schema = tool.input_schema;
      expect(schema.type, id).toBe("object");
      expect(schema.additionalProperties, id).toBe(false);
      for (const required of schema.required) {
        expect(Object.keys(schema.properties), `${id}.${required}`).toContain(required);
      }
      for (const [name, property] of Object.entries(schema.properties)) {
        expect(property.description.length, `${id}.${name}`).toBeGreaterThan(20);
        if (schema.required.includes(name)) {
          expect(property.type, `${id}.${name}`).not.toContain("null");
        } else {
          // A model that fills in every argument sends null for the ones it omits.
          expect(Array.isArray(property.type), `${id}.${name}`).toBe(true);
          expect(property.type, `${id}.${name}`).toContain("null");
        }
      }
    }
    expect(tools.create_mcp_connection.input_schema.required).toEqual(["name", "mcp_url"]);
    expect(tools.set_mcp_connection_tools.input_schema.required).toEqual([
      "mcp_connection_id",
      "tool_names",
    ]);
  });

  it("says for each tool whether it takes effect at once or waits for the user", () => {
    expect(tools.create_mcp_connection.description).toContain("connected immediately");
    expect(tools.create_mcp_connection.description).toContain("waiting_for_user");
    expect(tools.list_mcp_server_tools.description).toContain("nothing is changed");
    expect(tools.set_mcp_connection_tools.description).toContain("Takes effect immediately");
  });

  it("tells Aj not to ask for a URL that contains a key", () => {
    expect(tools.create_mcp_connection.description).toMatch(
      /Never ask the user to paste a URL that contains a key or token into the chat/
    );
  });

  it("has one prompt reference line per tool, and names no other identifier in backticks", () => {
    expect(fragment.prompt_reference).toHaveLength(Object.keys(tools).length);
    // The prompt test reads every backticked identifier as an attached tool.
    const listed = fragment.prompt_reference.flatMap((line) =>
      [...line.matchAll(/`([a-z][a-z0-9_]*)(?:\([^`]*\))?`/g)].map((m) => m[1])
    );
    expect(listed.sort()).toEqual(Object.keys(tools).sort());
    for (const line of fragment.prompt_reference) expect(line.startsWith("- `")).toBe(true);
  });
});
