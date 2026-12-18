import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import type { ApiMcpConnection, McpToolDef } from "@/types/api";

// --- next/navigation -------------------------------------------------------
// `replace` drops the query, as the router does; a test rerenders to see it.
let search = "";
const router = {
  push: vi.fn(),
  replace: vi.fn((path: string) => {
    search = path.split("?")[1] ?? "";
  }),
  prefetch: vi.fn(),
};
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(search),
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

const discover = vi.fn();
const listServerTools = vi.fn();
const startOAuth = vi.fn();
vi.mock("@/lib/mcp/connect", () => ({
  discoverMcp: (...a: unknown[]) => discover(...a),
  listMcpTools: (...a: unknown[]) => listServerTools(...a),
  startMcpOAuth: (...a: unknown[]) => startOAuth(...a),
}));

const createConnection = vi.fn();
vi.mock("@/lib/api/mcp-connections", () => ({
  mcpConnectionsApi: { create: (...a: unknown[]) => createConnection(...a) },
}));

import NewMcpConnectionPage from "../page";
import { MCP_QUICK_ADD_PRESETS } from "@/lib/constants/mcp-quick-add";
import { useMcpConnectionsStore } from "@/lib/stores/mcp-connections-store";
import { useOrgStore } from "@/lib/stores/org-store";

const SEARCH: McpToolDef = {
  name: "search_issues",
  description: "Search issues by text.",
  input_schema: { type: "object", properties: { query: { type: "string" } } },
};
const CREATE: McpToolDef = { name: "create_issue", description: "Create an issue.", input_schema: { type: "object" } };

const KEYED_URL = "https://mcp.tracker.example/pk_9b2e41/mcp?api_key=qk_51d0c3";
const SECRETS = ["pk_9b2e41", "qk_51d0c3"];

const nameInput = () => screen.getByLabelText("Name") as HTMLInputElement;
const urlInput = () => screen.getByLabelText("MCP URL") as HTMLInputElement;
const pageState = () => getPageData!().data;

function open(query: Record<string, string> = {}) {
  search = new URLSearchParams(query).toString();
  return render(<NewMcpConnectionPage />);
}

beforeEach(() => {
  for (const m of [router.push, router.replace, discover, listServerTools, startOAuth, createConnection]) {
    m.mockClear();
  }
  discover.mockReset();
  listServerTools.mockReset();
  createConnection.mockReset();
  search = "";
  getPageData = null;
  doPageAction = null;
  useMcpConnectionsStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
});

describe("/app/mcp-connections/new — filled in from the link Aj opens", () => {
  it("fills the name and URL from the query once, then takes them out of the address", async () => {
    const view = open({ name: "Tracker", mcp_url: KEYED_URL });

    expect(nameInput()).toHaveValue("Tracker");
    expect(urlInput()).toHaveValue(KEYED_URL);
    expect(screen.getByRole("button", { name: "Connect" })).toBeEnabled();
    // The URL can carry a key: it must not stay in the address bar or history.
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/app/mcp-connections/new"));
    expect(router.replace).toHaveBeenCalledTimes(1);

    // The query is gone; what was filled in stays, and the user can edit it.
    view.rerender(<NewMcpConnectionPage />);
    expect(nameInput()).toHaveValue("Tracker");
    expect(urlInput()).toHaveValue(KEYED_URL);
    fireEvent.change(nameInput(), { target: { value: "Tracker (work)" } });
    view.rerender(<NewMcpConnectionPage />);
    expect(nameInput()).toHaveValue("Tracker (work)");
    expect(router.replace).toHaveBeenCalledTimes(1);
    // Nothing starts by itself: Connect is the user's click.
    expect(discover).not.toHaveBeenCalled();
    expect(startOAuth).not.toHaveBeenCalled();
  });

  it("takes a new pair that arrives while the page is already open", async () => {
    const view = open({ name: "Tracker", mcp_url: KEYED_URL });
    await waitFor(() => expect(router.replace).toHaveBeenCalledTimes(1));
    view.rerender(<NewMcpConnectionPage />);

    search = new URLSearchParams({ name: "Docs", mcp_url: "https://docs.example.com/mcp" }).toString();
    view.rerender(<NewMcpConnectionPage />);

    expect(nameInput()).toHaveValue("Docs");
    expect(urlInput()).toHaveValue("https://docs.example.com/mcp");
    await waitFor(() => expect(router.replace).toHaveBeenCalledTimes(2));
  });

  it("fills only the name when the URL is left for the user to type", async () => {
    open({ name: "Tracker" });

    expect(nameInput()).toHaveValue("Tracker");
    expect(urlInput()).toHaveValue("");
    expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/app/mcp-connections/new"));
    expect(pageState()).toMatchObject({ name: "Tracker", mcp_host: null, has_mcp_url: false });
  });

  it("ignores an `mcp_url` that is not an http(s) URL", async () => {
    open({ name: "Tracker", mcp_url: "javascript:alert(1)" });

    expect(nameInput()).toHaveValue("Tracker");
    expect(urlInput()).toHaveValue("");
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
  });

  it("marks the quick-add preset the URL belongs to", () => {
    const preset = MCP_QUICK_ADD_PRESETS[0];
    open({ name: preset.name, mcp_url: preset.mcpUrl });

    expect(screen.getByRole("button", { name: new RegExp(preset.name) })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(pageState().preset).toEqual({ id: preset.id, name: preset.name });
  });

  it("opens empty and leaves the address alone without a query", () => {
    open();

    expect(nameInput()).toHaveValue("");
    expect(urlInput()).toHaveValue("");
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe("/app/mcp-connections/new — what Aj sees and can do", () => {
  it("gives the name and only the URL's host, and says which click is the user's", () => {
    open({ name: "Tracker", mcp_url: KEYED_URL });

    const state = pageState();
    expect(state).toMatchObject({
      page: "new_mcp_connection",
      name: "Tracker",
      mcp_host: "mcp.tracker.example",
      has_mcp_url: true,
      preset: null,
      connecting: false,
      saving: false,
      error: null,
      discovered: null,
      selected: null,
      next_user_step:
        "click Connect; a server that requires a sign-in then sends the browser to that server",
    });
    expect(state.note).toContain("Connect and Save connection are the user's clicks");
    expect(state.note).toContain("create_mcp_connection");
    expect(state.quick_add_presets).toHaveLength(MCP_QUICK_ADD_PRESETS.length);
    const text = JSON.stringify(getPageData!());
    for (const secret of SECRETS) expect(text, secret).not.toContain(secret);
  });

  it("asks for the name and URL while the form is empty", () => {
    open();
    expect(pageState()).toMatchObject({
      name: "",
      mcp_host: null,
      has_mcp_url: false,
      next_user_step: "fill in the name and the MCP URL, then click Connect",
    });
  });

  it("offers no action, so nothing Aj does can start the sign-in", async () => {
    discover.mockResolvedValue({ requires_auth: true });
    open({ name: "Tracker", mcp_url: KEYED_URL });

    expect(getPageData!().actions).toEqual({});
    for (const key of ["connect", "start_oauth", "save"]) {
      let result: unknown;
      await act(async () => {
        result = await doPageAction!(key, {});
      });
      expect(result, key).toMatchObject({ ok: false, code: "unknown_action" });
    }
    expect(discover).not.toHaveBeenCalled();
    expect(startOAuth).not.toHaveBeenCalled();

    // The user's click is what starts it.
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() =>
      expect(startOAuth).toHaveBeenCalledWith({
        name: "Tracker",
        mcpUrl: KEYED_URL,
        discovery: { requires_auth: true },
      })
    );
  });

  it("shows the tools found and selected once a server without sign-in has answered", async () => {
    discover.mockResolvedValue({ requires_auth: false });
    listServerTools.mockResolvedValue({ tools: [SEARCH, CREATE], needs_reauth: false });
    open({ name: "Tracker", mcp_url: KEYED_URL });

    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await screen.findByRole("switch", { name: "Include create_issue" });
    fireEvent.click(screen.getByRole("switch", { name: "Include create_issue" }));

    expect(pageState()).toMatchObject({
      discovered: {
        tool_count: 2,
        tools: [
          { name: "search_issues", description: "Search issues by text.", selected: true },
          { name: "create_issue", description: "Create an issue.", selected: false },
        ],
      },
      selected: ["search_issues"],
      next_user_step:
        "switch tools on or off, then click Save connection, which creates the connection",
    });

    // Saving stays the user's click and stores what they left switched on.
    const created: ApiMcpConnection = {
      mcp_connection_id: "m_new",
      org_id: "o1",
      name: "Tracker",
      mcp_url: KEYED_URL,
      requires_auth: false,
      selected_tools: [SEARCH],
      created_at: 1,
      updated_at: 1,
    };
    createConnection.mockResolvedValue(created);
    fireEvent.click(screen.getByRole("button", { name: "Save connection" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/app/mcp-connections/m_new"));
    expect(createConnection).toHaveBeenCalledWith({
      name: "Tracker",
      mcp_url: KEYED_URL,
      requires_auth: false,
      selected_tools: [SEARCH],
      org_id: "o1",
    });
  });

  it("passes an error on without the URL's key", async () => {
    discover.mockRejectedValue({
      status: 502,
      body: { error: `Could not reach ${KEYED_URL}: connection refused` },
    });
    open({ name: "Tracker", mcp_url: KEYED_URL });

    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(pageState().error).not.toBeNull());

    expect(pageState().error).toBe("Could not reach mcp.tracker.example: connection refused");
    const text = JSON.stringify(getPageData!());
    for (const secret of SECRETS) expect(text, secret).not.toContain(secret);
  });
});
