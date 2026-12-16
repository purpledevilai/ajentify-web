import { describe, it, expect, vi, beforeEach } from "vitest";
import type { HistoryContext } from "@ajentify/chat";
import type {
  ApiAgent,
  ApiContext,
  ApiContextMessage,
  ApiDefaultTool,
  ApiFilesystem,
  ApiMcpConnection,
  ApiOrgContextSummary,
  ApiPhoneNumber,
  ApiSchedule,
} from "@/types/api";

const listMcp = vi.fn();
const listPhoneNumbers = vi.fn();
const listFilesystems = vi.fn();
const listSchedules = vi.fn();
const listDefaultTools = vi.fn();
const listOrgContexts = vi.fn();
const getContext = vi.fn();
const getContextHistory = vi.fn();

vi.mock("@/lib/api/contexts", () => ({
  contextsApi: {
    listOrg: (...a: unknown[]) => listOrgContexts(...a),
    get: (...a: unknown[]) => getContext(...a),
  },
}));
// The user's own history has no wrapper: the shell calls `api.get` for it, as
// the chat page does. Every other path keeps the real client.
vi.mock("@/lib/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/client")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      get: (path: string, opts?: Parameters<typeof actual.api.get>[1]) =>
        path === "/context-history" ? getContextHistory(path) : actual.api.get(path, opts),
    },
  };
});

vi.mock("@/lib/api/mcp-connections", () => ({
  mcpConnectionsApi: { list: (...a: unknown[]) => listMcp(...a) },
}));
vi.mock("@/lib/api/phone-numbers", () => ({
  phoneNumbersApi: { listByOrg: (...a: unknown[]) => listPhoneNumbers(...a) },
}));
vi.mock("@/lib/api/filesystems", () => ({
  filesystemsApi: { list: (...a: unknown[]) => listFilesystems(...a) },
}));
vi.mock("@/lib/api/schedules", () => ({
  schedulesApi: { list: (...a: unknown[]) => listSchedules(...a) },
}));
vi.mock("@/lib/api/tools", () => ({
  toolsApi: { list: vi.fn(), listDefault: (...a: unknown[]) => listDefaultTools(...a) },
}));

import {
  READ_CONTEXT_LIMITS,
  buildDefaultToolsResult,
  createAjToolHandlers,
  cutText,
  redactCredentials,
  summarizeToolDescription,
} from "../aj-chat-shell";
import { ApiError } from "@/lib/api/errors";
import { TOOL_CATEGORY_COPY } from "@/lib/constants/default-tool-categories";
import { useAgentsStore } from "@/lib/stores/agents-store";
import { useAuthStore } from "@/lib/stores/auth-store";
import { useDefaultToolsStore } from "@/lib/stores/default-tools-store";
import { useFilesystemsStore } from "@/lib/stores/filesystems-store";
import { useMcpConnectionsStore } from "@/lib/stores/mcp-connections-store";
import { useModelsStore } from "@/lib/stores/models-store";
import { useOrgStore } from "@/lib/stores/org-store";
import { usePhoneNumbersStore } from "@/lib/stores/phone-numbers-store";
import { useSchedulesStore } from "@/lib/stores/schedules-store";

const navigateTo = vi.fn();
const handlers = createAjToolHandlers({ navigateTo });

/** Handlers ignore the SDK's call metadata; this keeps the calls short. */
const ctx = <T extends string>(toolName: T) => ({ toolCallId: "call_1", toolName });

function agent(over: Partial<ApiAgent> = {}): ApiAgent {
  return {
    agent_id: "agent_1",
    agent_name: "Reception",
    agent_description: "",
    prompt: "",
    org_id: "o1",
    is_public: false,
    created_at: 1,
    updated_at: 1,
    ...over,
  };
}

function setAgents(agents: ApiAgent[]) {
  useAgentsStore.setState({ data: agents, loaded: true });
}

beforeEach(() => {
  for (const mock of [
    listMcp,
    listPhoneNumbers,
    listFilesystems,
    listSchedules,
    listDefaultTools,
    listOrgContexts,
    getContext,
    getContextHistory,
    navigateTo,
  ]) {
    mock.mockReset();
  }
  useAuthStore.setState({
    user: { id: "user_1", email: "k@example.com", first_name: "K", last_name: "I", organizations: [] },
  });
  useMcpConnectionsStore.getState().reset();
  usePhoneNumbersStore.getState().reset();
  useFilesystemsStore.getState().reset();
  useSchedulesStore.getState().reset();
  useDefaultToolsStore.getState().reset();
  useAgentsStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
});

describe("navigate", () => {
  it("routes to the given path and reports it", () => {
    expect(handlers.navigate({ path: "/app/agents" }, ctx("navigate"))).toEqual({
      ok: true,
      path: "/app/agents",
    });
    expect(navigateTo).toHaveBeenCalledWith("/app/agents");
  });

  it("refuses a call without a path", () => {
    expect(handlers.navigate({}, ctx("navigate"))).toEqual({
      ok: false,
      error: "navigate is missing a `path` argument",
    });
    expect(navigateTo).not.toHaveBeenCalled();
  });
});

describe("list_mcp_connections", () => {
  const connection: ApiMcpConnection = {
    mcp_connection_id: "mcp_1",
    org_id: "o1",
    name: "Gmail",
    mcp_url: "https://user:url-password@gmailmcp.example.com/mcp/v1/path-key-123?api_key=query-key-456",
    requires_auth: true,
    access_token: "ACCESS-TOKEN-SECRET",
    refresh_token: "REFRESH-TOKEN-SECRET",
    token_endpoint: "https://auth.example.com/token",
    client_id: "oauth-client-id",
    issuer: "https://auth.example.com",
    selected_tools: [
      {
        name: "search_threads",
        description: "Search mail threads.",
        input_schema: { type: "object", properties: { q: { type: "string" } } },
      },
    ],
    stage_id: null,
    logical_name: null,
    created_at: 10,
    updated_at: 20,
  };

  it("returns the connections of the active org without credentials", async () => {
    listMcp.mockResolvedValue({ mcp_connections: [connection] });

    const result = await handlers.list_mcp_connections({}, ctx("list_mcp_connections"));

    expect(listMcp).toHaveBeenCalledWith("o1");
    expect(result).toEqual({
      count: 1,
      mcp_connections: [
        {
          mcp_connection_id: "mcp_1",
          name: "Gmail",
          mcp_host: "gmailmcp.example.com",
          requires_auth: true,
          selected_tools: [{ name: "search_threads", description: "Search mail threads." }],
          stage_id: null,
          logical_name: null,
          created_at: 10,
          updated_at: 20,
        },
      ],
    });
  });

  it("never leaks a token, the OAuth client, or a key carried in the URL", async () => {
    listMcp.mockResolvedValue({ mcp_connections: [connection] });

    const text = JSON.stringify(await handlers.list_mcp_connections({}, ctx("list_mcp_connections")));

    for (const secret of [
      "ACCESS-TOKEN-SECRET",
      "REFRESH-TOKEN-SECRET",
      "auth.example.com",
      "oauth-client-id",
      "url-password",
      "path-key-123",
      "query-key-456",
    ]) {
      expect(text).not.toContain(secret);
    }
    for (const key of ["access_token", "refresh_token", "token_endpoint", "client_id", "issuer", "mcp_url"]) {
      expect(text).not.toContain(`"${key}"`);
    }
  });

  it("survives a malformed URL", async () => {
    listMcp.mockResolvedValue({
      mcp_connections: [{ ...connection, mcp_url: "not a url", selected_tools: [] }],
    });
    const result = await handlers.list_mcp_connections({}, ctx("list_mcp_connections"));
    expect(result.mcp_connections[0].mcp_host).toBeNull();
    expect(result.mcp_connections[0].selected_tools).toEqual([]);
  });
});

describe("list_filesystems", () => {
  it("returns each filesystem with the root path agents use", async () => {
    const fs: ApiFilesystem = {
      filesystem_id: "fs_1",
      org_id: "o1",
      name: "Playbook",
      description: "How we handle support.",
      created_at: 1,
      updated_at: 2,
    };
    listFilesystems.mockResolvedValue({ filesystems: [fs] });

    const result = await handlers.list_filesystems({}, ctx("list_filesystems"));

    expect(listFilesystems).toHaveBeenCalledWith("o1");
    expect(result).toEqual({
      count: 1,
      filesystems: [
        {
          filesystem_id: "fs_1",
          name: "Playbook",
          description: "How we handle support.",
          root_path: "/fs_1",
          created_at: 1,
          updated_at: 2,
        },
      ],
    });
  });
});

describe("list_phone_numbers", () => {
  function phoneNumber(over: Partial<ApiPhoneNumber> = {}): ApiPhoneNumber {
    return {
      phone_number_id: "pn_1",
      org_id: "o1",
      phone_number: "+61400000000",
      provider: "twilio",
      ownership: "byo",
      agent_id: "agent_1",
      friendly_name: "Front desk",
      twilio_account_sid: "AC-ACCOUNT-SID",
      twilio_phone_number_sid: "PN-NUMBER-SID",
      has_twilio_auth_token: true,
      created_by: "user_1",
      created_at: 1,
      updated_at: 2,
      ...over,
    };
  }

  it("returns numbers with the answering agent's name", async () => {
    setAgents([agent()]);
    listPhoneNumbers.mockResolvedValue({
      phone_numbers: [phoneNumber(), phoneNumber({ phone_number_id: "pn_2", agent_id: null })],
    });

    const result = await handlers.list_phone_numbers({}, ctx("list_phone_numbers"));

    expect(listPhoneNumbers).toHaveBeenCalledWith("o1");
    expect(result.count).toBe(2);
    expect(result.phone_numbers[0]).toEqual({
      phone_number_id: "pn_1",
      phone_number: "+61400000000",
      friendly_name: "Front desk",
      provider: "twilio",
      ownership: "byo",
      agent_id: "agent_1",
      agent_name: "Reception",
      created_at: 1,
      updated_at: 2,
    });
    expect(result.phone_numbers[1]).toMatchObject({ agent_id: null, agent_name: null });
  });

  it("never returns Twilio credentials or account identifiers", async () => {
    setAgents([agent()]);
    // A token is never sent by today's API; the summary must not pass one
    // through if a row ever carries it.
    const withToken = { ...phoneNumber(), twilio_auth_token: "TWILIO-AUTH-TOKEN" };
    listPhoneNumbers.mockResolvedValue({ phone_numbers: [withToken] });

    const text = JSON.stringify(await handlers.list_phone_numbers({}, ctx("list_phone_numbers")));

    expect(text).not.toContain("TWILIO-AUTH-TOKEN");
    expect(text).not.toContain("AC-ACCOUNT-SID");
    expect(text).not.toContain("PN-NUMBER-SID");
    expect(text).not.toContain("twilio_");
  });

  it("still lists the numbers when the agents cannot be loaded", async () => {
    const ensureLoaded = useAgentsStore.getState().ensureLoaded;
    useAgentsStore.setState({
      ensureLoaded: () => Promise.reject(new Error("agents down")),
    });
    listPhoneNumbers.mockResolvedValue({ phone_numbers: [phoneNumber()] });

    try {
      const result = await handlers.list_phone_numbers({}, ctx("list_phone_numbers"));
      expect(result.phone_numbers[0]).toMatchObject({ agent_id: "agent_1", agent_name: null });
    } finally {
      useAgentsStore.setState({ ensureLoaded });
    }
  });
});

describe("list_schedules", () => {
  function schedule(over: Partial<ApiSchedule> = {}): ApiSchedule {
    return {
      schedule_id: "sch_1",
      org_id: "o1",
      agent_id: "agent_1",
      name: null,
      schedule_expression: "cron(0 9 ? * MON-FRI *)",
      timezone: "Australia/Melbourne",
      enabled: true,
      prompt_args: null,
      message: "Send the morning digest.",
      created_by: "user_1",
      client_id: "client_1",
      created_at: 1,
      updated_at: 2,
      run_count: 3,
      last_run_at: 100,
      last_context_id: "ctx_9",
      last_status: "ok",
      last_error: null,
      ...over,
    };
  }

  it("loads one agent's schedules when agent_id is given", async () => {
    setAgents([agent(), agent({ agent_id: "agent_2", agent_name: "Billing" })]);
    listSchedules.mockResolvedValue({ schedules: [schedule()] });

    const result = await handlers.list_schedules({ agent_id: "agent_1" }, ctx("list_schedules"));

    expect(listSchedules).toHaveBeenCalledTimes(1);
    expect(listSchedules).toHaveBeenCalledWith("agent_1");
    expect(result).toEqual({
      count: 1,
      scope: "agent",
      schedules: [
        {
          schedule_id: "sch_1",
          agent_id: "agent_1",
          agent_name: "Reception",
          name: null,
          schedule_expression: "cron(0 9 ? * MON-FRI *)",
          timezone: "Australia/Melbourne",
          enabled: true,
          message: "Send the morning digest.",
          prompt_args: null,
          run_count: 3,
          last_run_at: 100,
          last_status: "ok",
          last_error: null,
          last_context_id: "ctx_9",
          created_at: 1,
          updated_at: 2,
        },
      ],
    });
  });

  it("scans every agent of the organization when agent_id is omitted", async () => {
    const agents = Array.from({ length: 7 }, (_, i) =>
      agent({ agent_id: `agent_${i}`, agent_name: `Agent ${i}` })
    );
    setAgents(agents);
    listSchedules.mockImplementation(async (agentId: string) => ({
      schedules:
        agentId === "agent_2" || agentId === "agent_6"
          ? [schedule({ schedule_id: `sch_${agentId}`, agent_id: agentId })]
          : [],
    }));

    const result = await handlers.list_schedules({}, ctx("list_schedules"));

    expect(listSchedules.mock.calls.map((c) => c[0]).sort()).toEqual(
      agents.map((a) => a.agent_id).sort()
    );
    expect(result.scope).toBe("organization");
    expect(result.count).toBe(2);
    expect(result.schedules.map((s) => [s.schedule_id, s.agent_name])).toEqual([
      ["sch_agent_2", "Agent 2"],
      ["sch_agent_6", "Agent 6"],
    ]);
    expect(result).not.toHaveProperty("failed_agent_ids");
  });

  it("treats a null agent_id (how a model may send an omitted argument) as omitted", async () => {
    setAgents([agent()]);
    listSchedules.mockResolvedValue({ schedules: [] });

    const result = await handlers.list_schedules(
      { agent_id: null as unknown as undefined },
      ctx("list_schedules")
    );

    expect(result.scope).toBe("organization");
  });

  it("names the agents it could not read instead of failing the whole list", async () => {
    setAgents([agent(), agent({ agent_id: "agent_2", agent_name: "Billing" })]);
    listSchedules.mockImplementation(async (agentId: string) => {
      if (agentId === "agent_2") throw new Error("boom");
      return { schedules: [schedule()] };
    });

    const result = await handlers.list_schedules({}, ctx("list_schedules"));

    expect(result.count).toBe(1);
    expect(result.failed_agent_ids).toEqual(["agent_2"]);
  });

  it("reports an agent it cannot read, rather than throwing", async () => {
    setAgents([agent()]);
    listSchedules.mockRejectedValue(new Error("Agent does not belong to user"));

    const result = await handlers.list_schedules({ agent_id: "agent_x" }, ctx("list_schedules"));

    expect(result).toEqual({
      count: 0,
      scope: "agent",
      schedules: [],
      error: "could not load schedules for agent agent_x: Agent does not belong to user",
    });
  });

  it("leaves out who created the schedule and its client", async () => {
    setAgents([agent()]);
    listSchedules.mockResolvedValue({ schedules: [schedule()] });

    const text = JSON.stringify(
      await handlers.list_schedules({ agent_id: "agent_1" }, ctx("list_schedules"))
    );

    expect(text).not.toContain("created_by");
    expect(text).not.toContain("client_id");
    expect(text).not.toContain("user_1");
  });
});

describe("list_contexts", () => {
  function orgContext(over: Partial<ApiOrgContextSummary> = {}): ApiOrgContextSummary {
    return {
      context_id: "org_1",
      agent_id: "agent_1",
      org_id: "o1",
      user_id: "apikey_owner_id",
      client_id: "client_1",
      owner_kind: "api_key",
      last_message_preview: "Thanks, that worked.",
      created_at: 90,
      updated_at: 100,
      expires_at: null,
      ...over,
    };
  }

  function ownContext(
    over: Partial<Omit<HistoryContext, "agent">> & { agent_id?: string } = {}
  ): HistoryContext {
    const { agent_id = "agent_1", ...rest } = over;
    return {
      context_id: "own_1",
      user_id: "user_1",
      client_id: "client_me",
      last_message: "Run finished.",
      created_at: 90,
      updated_at: 100,
      expires_at: null,
      agent: { agent_id, agent_name: `Name of ${agent_id}`, agent_description: "" },
      ...rest,
    };
  }

  const list = (args: Parameters<typeof handlers.list_contexts>[0] = {}) =>
    handlers.list_contexts(args, ctx("list_contexts"));
  const ids = (result: Awaited<ReturnType<typeof list>>) => result.contexts.map((c) => c.context_id);

  beforeEach(() => {
    setAgents([agent(), agent({ agent_id: "agent_2", agent_name: "Billing" })]);
    listOrgContexts.mockResolvedValue({ contexts: [], next_cursor: null });
    getContextHistory.mockResolvedValue({ contexts: [] });
  });

  it("merges the organization's conversations with the user's own, newest first, each labelled", async () => {
    listOrgContexts.mockResolvedValue({
      contexts: [
        orgContext({ context_id: "org_new", updated_at: 300 }),
        orgContext({ context_id: "org_old", updated_at: 100, owner_kind: "public", client_id: null }),
      ],
      next_cursor: null,
    });
    getContextHistory.mockResolvedValue({
      contexts: [ownContext({ context_id: "own_mid", updated_at: 200, created_at: 150 })],
    });

    const result = await list();

    expect(listOrgContexts).toHaveBeenCalledWith({
      org_id: "o1",
      agent_id: undefined,
      client_id: undefined,
      limit: 20,
      cursor: undefined,
    });
    expect(getContextHistory).toHaveBeenCalledWith("/context-history");
    expect(result).toEqual({
      count: 3,
      contexts: [
        {
          context_id: "org_new",
          agent_id: "agent_1",
          agent_name: "Reception",
          owner_kind: "api_key",
          source: "organization",
          client_id: "client_1",
          last_message_preview: "Thanks, that worked.",
          created_at: 90,
          updated_at: 300,
        },
        {
          context_id: "own_mid",
          agent_id: "agent_1",
          agent_name: "Name of agent_1",
          owner_kind: "user",
          source: "own_history",
          client_id: "client_me",
          last_message_preview: "Run finished.",
          created_at: 150,
          updated_at: 200,
        },
        {
          context_id: "org_old",
          agent_id: "agent_1",
          agent_name: "Reception",
          owner_kind: "public",
          source: "organization",
          client_id: null,
          last_message_preview: "Thanks, that worked.",
          created_at: 90,
          updated_at: 100,
        },
      ],
      next_cursor: null,
    });
  });

  it("gives a conversation that is in both lists once", async () => {
    // Current APIs put the caller's own conversations in the organization's list too.
    listOrgContexts.mockResolvedValue({
      contexts: [orgContext({ context_id: "mine", owner_kind: "user", updated_at: 300 })],
      next_cursor: null,
    });
    getContextHistory.mockResolvedValue({
      contexts: [ownContext({ context_id: "mine", updated_at: 300 })],
    });

    const result = await list();

    expect(ids(result)).toEqual(["mine"]);
    expect(result.contexts[0]).toMatchObject({ owner_kind: "user", source: "organization" });
  });

  it("narrows the user's own history to the active organization's agents", async () => {
    getContextHistory.mockResolvedValue({
      contexts: [
        ownContext({ context_id: "here", updated_at: 200 }),
        ownContext({ context_id: "other_org", agent_id: "agent_of_another_org", updated_at: 300 }),
      ],
    });

    const result = await list();

    expect(ids(result)).toEqual(["here"]);
    expect(JSON.stringify(result)).not.toContain("agent_of_another_org");
  });

  it("leaves the user's own history out when it cannot tell which organization a row belongs to", async () => {
    const ensureLoaded = useAgentsStore.getState().ensureLoaded;
    useAgentsStore.setState({ ensureLoaded: () => Promise.reject(new Error("agents down")) });
    listOrgContexts.mockResolvedValue({ contexts: [orgContext()], next_cursor: null });
    getContextHistory.mockResolvedValue({
      contexts: [ownContext({ context_id: "other_org", agent_id: "agent_of_another_org" })],
    });

    try {
      const result = await list();
      expect(ids(result)).toEqual(["org_1"]);
      expect(result.contexts[0].agent_name).toBeNull();
      expect(result.failed_sources).toEqual([
        { source: "own_history", error: expect.stringContaining("agents down") },
      ]);
    } finally {
      useAgentsStore.setState({ ensureLoaded });
    }
  });

  it("filters both lists by agent and by client", async () => {
    listOrgContexts.mockResolvedValue({
      contexts: [orgContext({ context_id: "org_hit", agent_id: "agent_2", client_id: "c9", updated_at: 50 })],
      next_cursor: null,
    });
    getContextHistory.mockResolvedValue({
      contexts: [
        ownContext({ context_id: "own_hit", agent_id: "agent_2", client_id: "c9", updated_at: 60 }),
        ownContext({ context_id: "own_other_agent", agent_id: "agent_1", client_id: "c9", updated_at: 70 }),
        ownContext({ context_id: "own_other_client", agent_id: "agent_2", client_id: "c1", updated_at: 80 }),
      ],
    });

    const result = await list({ agent_id: " agent_2 ", client_id: "c9" });

    expect(listOrgContexts).toHaveBeenCalledWith(
      expect.objectContaining({ org_id: "o1", agent_id: "agent_2", client_id: "c9" })
    );
    expect(ids(result)).toEqual(["own_hit", "org_hit"]);

    const byAgent = await list({ agent_id: "agent_2" });
    expect(ids(byAgent)).toEqual(["own_other_client", "own_hit", "org_hit"]);
  });

  it("pages with the cursor, keeping the merged order and giving nothing twice", async () => {
    const pages: Record<string, { contexts: ApiOrgContextSummary[]; next_cursor: string | null }> = {
      first: {
        contexts: [
          orgContext({ context_id: "org_500", updated_at: 500 }),
          orgContext({ context_id: "org_400", updated_at: 400 }),
        ],
        next_cursor: "API-CURSOR-1",
      },
      "API-CURSOR-1": {
        contexts: [
          // Same second as the end of the first page, and also in the user's
          // history: it went out with the first page.
          orgContext({ context_id: "own_400", updated_at: 400, owner_kind: "user" }),
          orgContext({ context_id: "org_300", updated_at: 300 }),
          // In both lists, on this page.
          orgContext({ context_id: "own_200", updated_at: 200, owner_kind: "user" }),
        ],
        next_cursor: "API-CURSOR-2",
      },
      "API-CURSOR-2": {
        contexts: [orgContext({ context_id: "org_100", updated_at: 100 })],
        next_cursor: null,
      },
    };
    listOrgContexts.mockImplementation(async (p: { cursor?: string }) => pages[p.cursor ?? "first"]);
    getContextHistory.mockResolvedValue({
      contexts: [
        ownContext({ context_id: "own_450", updated_at: 450 }),
        ownContext({ context_id: "own_400", updated_at: 400 }),
        ownContext({ context_id: "own_250", updated_at: 250 }),
        ownContext({ context_id: "own_200", updated_at: 200 }),
        ownContext({ context_id: "own_50", updated_at: 50 }),
      ],
    });

    const first = await list({ limit: 2 });
    expect(ids(first)).toEqual(["org_500", "own_450", "org_400", "own_400"]);
    expect(first.next_cursor).toEqual(expect.any(String));
    expect(listOrgContexts).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 2, cursor: undefined }));

    const second = await list({ limit: 2, cursor: first.next_cursor! });
    expect(listOrgContexts).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "API-CURSOR-1" }));
    expect(ids(second)).toEqual(["org_300", "own_250", "own_200"]);

    const third = await list({ limit: 2, cursor: second.next_cursor! });
    expect(listOrgContexts).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: "API-CURSOR-2" }));
    expect(ids(third)).toEqual(["org_100", "own_50"]);
    expect(third.next_cursor).toBeNull();

    const everything = [...first.contexts, ...second.contexts, ...third.contexts];
    expect(new Set(everything.map((c) => c.context_id)).size).toBe(everything.length);
    const times = everything.map((c) => c.updated_at);
    expect(times).toEqual([...times].sort((a, b) => b - a));
  });

  it("bounds the page size", async () => {
    await list({ limit: 500 });
    expect(listOrgContexts).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 50 }));
    await list({ limit: 0 });
    expect(listOrgContexts).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 1 }));
    await list({ limit: "7" as unknown as number });
    expect(listOrgContexts).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 7 }));
    // How a model may send omitted arguments.
    await list({
      limit: null as unknown as undefined,
      agent_id: null as unknown as undefined,
      cursor: null as unknown as undefined,
    });
    expect(listOrgContexts).toHaveBeenLastCalledWith({
      org_id: "o1",
      agent_id: undefined,
      client_id: undefined,
      limit: 20,
      cursor: undefined,
    });
  });

  it("shortens a long last message to a preview", async () => {
    getContextHistory.mockResolvedValue({
      contexts: [ownContext({ last_message: `Dear team,\n\n${"word ".repeat(400)}` })],
    });

    const preview = (await list()).contexts[0].last_message_preview!;

    expect(preview.length).toBeLessThanOrEqual(200);
    expect(preview.startsWith("Dear team, word word")).toBe(true);
    expect(preview.endsWith("…")).toBe(true);
  });

  it("names the source it could not read and still returns the other", async () => {
    listOrgContexts.mockRejectedValue(new ApiError(500, { error: "org list is down" }));
    getContextHistory.mockResolvedValue({ contexts: [ownContext()] });

    const withoutOrg = await list();
    expect(ids(withoutOrg)).toEqual(["own_1"]);
    expect(withoutOrg.failed_sources).toEqual([{ source: "organization", error: "org list is down" }]);
    expect(withoutOrg).not.toHaveProperty("error");

    listOrgContexts.mockResolvedValue({ contexts: [orgContext()], next_cursor: null });
    getContextHistory.mockRejectedValue(new Error("Failed to fetch"));

    const withoutOwn = await list();
    expect(ids(withoutOwn)).toEqual(["org_1"]);
    expect(withoutOwn.failed_sources).toEqual([{ source: "own_history", error: "Failed to fetch" }]);
  });

  it("returns an error result, rather than throwing, when nothing can be loaded", async () => {
    listOrgContexts.mockRejectedValue(new ApiError(403, { error: "User is not a member of the specified organization" }));
    getContextHistory.mockRejectedValue(new Error("Failed to fetch"));

    const result = await list({ agent_id: "agent_1" });

    expect(result).toEqual({
      count: 0,
      contexts: [],
      next_cursor: null,
      error:
        "could not load conversations: organization: User is not a member of the specified organization; own_history: Failed to fetch",
    });
  });

  it("returns an error result when a later page cannot be loaded", async () => {
    listOrgContexts.mockResolvedValueOnce({ contexts: [orgContext()], next_cursor: "API-CURSOR-1" });
    const first = await list();
    listOrgContexts.mockRejectedValue(new ApiError(400, { error: "Invalid cursor" }));
    getContextHistory.mockResolvedValue({ contexts: [ownContext({ updated_at: 1 })] });

    const result = await list({ cursor: first.next_cursor! });

    expect(result.contexts).toEqual([]);
    expect(result.error).toBe("could not load the next page of conversations: Invalid cursor");
  });

  it("refuses a cursor it did not issue, without calling the API", async () => {
    const result = await list({ cursor: "not-a-cursor" });

    expect(result.error).toMatch(/`cursor` is not a next_cursor/);
    expect(listOrgContexts).not.toHaveBeenCalled();
    expect(getContextHistory).not.toHaveBeenCalled();
  });

  it("says so when no organization is active", async () => {
    useOrgStore.setState({ activeOrgId: null });

    const result = await list();

    expect(result).toMatchObject({ count: 0, contexts: [], next_cursor: null });
    expect(result.error).toMatch(/no organization is active/);
    expect(listOrgContexts).not.toHaveBeenCalled();
  });

  it("points at list_agents when the agent id is not one of the organization's", async () => {
    const result = await list({ agent_id: "agent_typo" });

    expect(result.count).toBe(0);
    expect(result.note).toMatch(/no agent with id 'agent_typo'.*list_agents/);
    expect(await list({ agent_id: "agent_1" })).not.toHaveProperty("note");
  });

  it("never returns owner ids, the organization id, or a credential a row carries", async () => {
    listOrgContexts.mockResolvedValue({
      contexts: [
        {
          ...orgContext({ last_message_preview: 'Calling with {"api_key": "sk-PREVIEW-KEY"}' }),
          // Not sent by today's API; must not ride along if a row ever has one.
          client_api_key: "CLIENT-API-KEY",
          user_defined: { auth_token: "USER-DEFINED-TOKEN" },
        },
      ],
      next_cursor: null,
    });
    getContextHistory.mockResolvedValue({
      contexts: [{ ...ownContext(), client_api_key: "HISTORY-CLIENT-KEY" }],
    });

    const result = await list();
    const text = JSON.stringify(result);

    expect(result.count).toBe(2);
    for (const secret of [
      "apikey_owner_id",
      "user_1",
      "CLIENT-API-KEY",
      "HISTORY-CLIENT-KEY",
      "USER-DEFINED-TOKEN",
      "sk-PREVIEW-KEY",
    ]) {
      expect(text).not.toContain(secret);
    }
    for (const key of ["user_id", "org_id", "expires_at", "client_api_key", "user_defined", "agent_description"]) {
      expect(text).not.toContain(`"${key}"`);
    }
  });
});

describe("read_context", () => {
  const MESSAGES: ApiContextMessage[] = [
    { sender: "system", message: "Session started." },
    { sender: "human", message: "Where is my order 1042?" },
    {
      type: "tool_call",
      tool_call_id: "call_abc",
      tool_name: "lookup_order",
      tool_input: { order_id: "1042", api_key: "INPUT-API-KEY" },
    },
    {
      type: "tool_response",
      tool_call_id: "call_abc",
      tool_output: '{"status": "shipped", "access_token": "OUTPUT-TOKEN"}',
    },
    { sender: "ai", message: "It shipped yesterday." },
  ];

  function context(over: Partial<ApiContext> = {}): ApiContext {
    return {
      context_id: "ctx_1",
      agent_id: "agent_1",
      org_id: "o1",
      user_id: "apikey_owner_id",
      client_id: "client_1",
      messages: MESSAGES,
      system_prompt: "You are Reception. Be brief.",
      user_defined: { auth_token: "USER-DEFINED-TOKEN" },
      model_id: "gpt-5.6-sol",
      context_percentage: 12.5,
      created_at: 100,
      updated_at: 200,
      expires_at: 999,
      ...over,
    };
  }

  /** `count` human/ai turns of `chars` characters each. */
  function chatter(count: number, chars: number): ApiContextMessage[] {
    return Array.from({ length: count }, (_, i) => ({
      sender: i % 2 === 0 ? ("human" as const) : ("ai" as const),
      message: `m${i} ${"x".repeat(chars)}`.slice(0, chars),
    }));
  }

  const read = (args: Parameters<typeof handlers.read_context>[0] = { context_id: "ctx_1" }) =>
    handlers.read_context(args, ctx("read_context"));
  /** The successful result, or a failed test. */
  async function readOk(args?: Parameters<typeof read>[0]) {
    const result = await read(args);
    if ("error" in result) throw new Error(result.error);
    return result;
  }
  const size = (value: unknown) => JSON.stringify(value).length;
  /** "Roughly 30 KB" for a whole result. */
  const RESULT_CAP = 30_000;

  beforeEach(() => {
    setAgents([agent()]);
    getContext.mockResolvedValue(context());
  });

  it("returns the conversation's facts and its messages in order, with who spoke", async () => {
    const result = await readOk();

    expect(getContext).toHaveBeenCalledWith("ctx_1", true);
    expect(result).toEqual({
      context_id: "ctx_1",
      agent_id: "agent_1",
      agent_name: "Reception",
      model_id: "gpt-5.6-sol",
      owner_kind: "api_key",
      client_id: "client_1",
      created_at: 100,
      updated_at: 200,
      total_messages: 5,
      message_counts: { human: 1, ai: 1, system: 1, tool_call: 1, tool_result: 1 },
      offset: 0,
      returned: 5,
      next_offset: null,
      messages: [
        { index: 0, role: "system", text: "Session started." },
        { index: 1, role: "human", text: "Where is my order 1042?" },
        { index: 2, role: "tool_call", tool_name: "lookup_order" },
        { index: 3, role: "tool_result", tool_name: "lookup_order", output_chars: 53 },
        { index: 4, role: "ai", text: "It shipped yesterday." },
      ],
    });
  });

  it("says who owns the conversation", async () => {
    getContext.mockResolvedValue(context({ user_id: "public" }));
    expect((await readOk()).owner_kind).toBe("public");
    getContext.mockResolvedValue(context({ user_id: "user_1" }));
    expect((await readOk()).owner_kind).toBe("user");
  });

  it("shows tool inputs and outputs only when asked, with credential-like values blanked", async () => {
    const plain = JSON.stringify(await readOk());
    expect(plain).not.toContain("order_id");
    expect(plain).not.toContain("status");
    expect(plain).not.toContain('"input"');
    expect(plain).not.toContain('"output"');

    const result = await readOk({ context_id: "ctx_1", include_tool_io: true });

    expect(result.messages[2]).toEqual({
      index: 2,
      role: "tool_call",
      tool_name: "lookup_order",
      input: '{"order_id":"1042","api_key":"[redacted]"}',
    });
    expect(result.messages[3]).toEqual({
      index: 3,
      role: "tool_result",
      tool_name: "lookup_order",
      output_chars: 53,
      output: '{"status": "shipped", "access_token": "[redacted]"}',
    });
    // The human and ai entries are the same either way.
    expect(result.messages[1]).toEqual({ index: 1, role: "human", text: "Where is my order 1042?" });
  });

  it("includes the system prompt snapshot only when asked", async () => {
    const plain = await readOk();
    expect(plain).not.toHaveProperty("system_prompt");
    expect(JSON.stringify(plain)).not.toContain("You are Reception");

    const asked = await readOk({ context_id: "ctx_1", include_system_prompt: true });
    expect(asked.system_prompt).toBe("You are Reception. Be brief.");
    expect(asked).not.toHaveProperty("system_prompt_truncated");

    getContext.mockResolvedValue(context({ system_prompt: null }));
    const none = await readOk({ context_id: "ctx_1", include_system_prompt: true });
    expect(none.system_prompt).toBeNull();
    expect(none.note).toMatch(/no stored system prompt/);
  });

  it("cuts a very long message and marks the cut", async () => {
    getContext.mockResolvedValue(
      context({
        messages: [
          { sender: "human", message: "short" },
          { sender: "ai", message: `START ${"y".repeat(49_990)} END` },
        ],
      })
    );

    const result = await readOk();
    const long = result.messages[1];

    if (long.role !== "ai") throw new Error("expected the ai message");
    expect(long.truncated).toBe(true);
    expect(long.total_chars).toBe(50_000);
    expect(long.text.startsWith("START yyy")).toBe(true);
    expect(long.text.endsWith("\n…[truncated: first 4000 of 50000 characters shown]")).toBe(true);
    expect(long.text.length).toBeLessThan(READ_CONTEXT_LIMITS.messageChars + 100);
    expect(long.text).not.toContain("END");
    expect(result.messages[0]).toEqual({ index: 0, role: "human", text: "short" });
    expect(result.note).toMatch(/index as offset and limit 1/);
    expect(size(result)).toBeLessThan(RESULT_CAP);
  });

  it("reads one cut message further with limit 1, still marked and bounded", async () => {
    getContext.mockResolvedValue(
      context({
        messages: [
          { sender: "human", message: "short" },
          { sender: "ai", message: `START ${"y".repeat(49_990)} END` },
        ],
      })
    );

    const result = await readOk({ context_id: "ctx_1", offset: 1, limit: 1 });
    const long = result.messages[0];

    if (long.role !== "ai") throw new Error("expected the ai message");
    expect(result.returned).toBe(1);
    expect(long.index).toBe(1);
    expect(long.text.endsWith("\n…[truncated: first 20000 of 50000 characters shown]")).toBe(true);
    expect(long.truncated).toBe(true);
    expect(result.note).toMatch(/the rest cannot be read here/);
    expect(size(result)).toBeLessThan(RESULT_CAP);
  });

  it("cuts a huge tool output, marks it, and keeps the whole result under the cap", async () => {
    const huge = `{"rows": "${"z".repeat(350_000)}"} TAIL`;
    const messages: ApiContextMessage[] = [];
    for (let i = 0; i < 30; i++) {
      messages.push(
        { sender: "human", message: `question ${i} ${"q".repeat(6_000)}` },
        { type: "tool_call", tool_call_id: `call_${i}`, tool_name: "search", tool_input: { q: "w".repeat(9_000) } },
        { type: "tool_response", tool_call_id: `call_${i}`, tool_output: huge },
        { sender: "ai", message: `answer ${i}` }
      );
    }
    getContext.mockResolvedValue(context({ messages }));

    const result = await readOk({ context_id: "ctx_1", include_tool_io: true, limit: 100 });

    expect(size(result)).toBeLessThan(RESULT_CAP);
    expect(result.total_messages).toBe(120);
    expect(result.returned).toBeGreaterThan(4);
    expect(result.returned).toBeLessThan(100);
    expect(result.next_offset).toBe(result.returned);
    expect(result.note).toContain(`continue with offset ${result.returned}`);

    const output = result.messages[2];
    if (output.role !== "tool_result") throw new Error("expected a tool result");
    expect(output.output_chars).toBe(huge.length);
    expect(output.truncated).toBe(true);
    expect(output.output!.endsWith(`\n…[truncated: first 2000 of ${huge.length} characters shown]`)).toBe(true);
    expect(JSON.stringify(result)).not.toContain("TAIL");

    const input = result.messages[1];
    if (input.role !== "tool_call") throw new Error("expected a tool call");
    expect(input.truncated).toBe(true);
    expect(input.input!).toMatch(/…\[truncated: first 2000 of \d+ characters shown\]$/);

    // Without tool inputs and outputs the same conversation is far smaller.
    const plain = await readOk({ context_id: "ctx_1", limit: 100 });
    expect(size(plain)).toBeLessThan(RESULT_CAP);
    expect(JSON.stringify(plain)).not.toContain("zzzz");
  });

  it("stays under the cap with the system prompt included", async () => {
    getContext.mockResolvedValue(
      context({ system_prompt: `PROMPT ${"p".repeat(60_000)}`, messages: chatter(60, 3_000) })
    );

    const result = await readOk({ context_id: "ctx_1", include_system_prompt: true });

    expect(size(result)).toBeLessThan(RESULT_CAP);
    expect(result.system_prompt_truncated).toBe(true);
    expect(result.system_prompt!).toMatch(/…\[truncated: first 20000 of 60007 characters shown\]$/);
    expect(result.returned).toBeGreaterThanOrEqual(1);
    expect(result.next_offset).toBe(result.returned);
  });

  it("stays under the cap when a message is all characters that JSON escapes", async () => {
    getContext.mockResolvedValue(
      context({ messages: [{ sender: "human", message: '"\n'.repeat(40_000) }] })
    );

    for (const args of [{ context_id: "ctx_1" }, { context_id: "ctx_1", limit: 1 }]) {
      const result = await readOk(args);
      expect(size(result)).toBeLessThan(RESULT_CAP);
      expect(result.returned).toBe(1);
      expect(result.messages[0]).toMatchObject({ truncated: true, total_chars: 80_000 });
    }
  });

  it("returns the later part of a conversation with offset and limit", async () => {
    getContext.mockResolvedValue(context({ messages: chatter(10, 20) }));

    const middle = await readOk({ context_id: "ctx_1", offset: 6, limit: 3 });
    expect(middle.messages.map((m) => m.index)).toEqual([6, 7, 8]);
    expect(middle.messages[0]).toMatchObject({ role: "human", text: expect.stringMatching(/^m6 /) });
    expect(middle).toMatchObject({ total_messages: 10, offset: 6, returned: 3, next_offset: 9 });

    const last = await readOk({ context_id: "ctx_1", offset: 9 });
    expect(last.messages.map((m) => m.index)).toEqual([9]);
    expect(last.next_offset).toBeNull();

    const past = await readOk({ context_id: "ctx_1", offset: 50 });
    expect(past).toMatchObject({ returned: 0, messages: [], next_offset: null, total_messages: 10 });
    expect(past.note).toMatch(/offset 50 is past the end.*10 messages/);
  });

  it("reaches every message of a long conversation by following next_offset", async () => {
    getContext.mockResolvedValue(context({ messages: chatter(137, 2_500) }));

    const seen: number[] = [];
    let offset: number | null = 0;
    let calls = 0;
    while (offset !== null) {
      const page = await readOk({ context_id: "ctx_1", offset, limit: 100 });
      expect(size(page)).toBeLessThan(RESULT_CAP);
      seen.push(...page.messages.map((m) => m.index));
      offset = page.next_offset;
      if (++calls > 137) throw new Error("next_offset does not advance");
    }

    expect(seen).toEqual(Array.from({ length: 137 }, (_, i) => i));
    expect(calls).toBeGreaterThan(1);
  });

  it("bounds limit and tolerates arguments sent as null or strings", async () => {
    getContext.mockResolvedValue(context({ messages: chatter(150, 10) }));

    expect((await readOk({ context_id: "ctx_1", limit: 1_000 })).returned).toBe(100);
    expect((await readOk({ context_id: "ctx_1" })).returned).toBe(50);
    const loose = await readOk({
      context_id: " ctx_1 ",
      offset: "140" as unknown as number,
      limit: null as unknown as undefined,
      include_tool_io: null as unknown as undefined,
    });
    expect(loose.messages.map((m) => m.index)).toEqual([140, 141, 142, 143, 144, 145, 146, 147, 148, 149]);
    expect(getContext).toHaveBeenLastCalledWith("ctx_1", true);
  });

  it("reports the full size of an output the API already shortened, under one marker", async () => {
    getContext.mockResolvedValue(
      context({
        messages: [
          { type: "tool_call", tool_call_id: "c1", tool_name: "view_url", tool_input: {} },
          {
            type: "tool_response",
            tool_call_id: "c1",
            tool_output: `${"a".repeat(8_000)}\n\n[TOOL OUTPUT TRIMMED: showing the first 8000 of 352000 characters]`,
          },
        ],
      })
    );

    const plain = await readOk();
    expect(plain.messages[1]).toEqual({
      index: 1,
      role: "tool_result",
      tool_name: "view_url",
      output_chars: 352_000,
    });

    const one = await readOk({ context_id: "ctx_1", offset: 1, limit: 1, include_tool_io: true });
    const output = one.messages[0];
    if (output.role !== "tool_result") throw new Error("expected a tool result");
    expect(output.truncated).toBe(true);
    expect(output.output!.endsWith("\n…[truncated: first 8000 of 352000 characters shown]")).toBe(true);
    expect(output.output).not.toContain("TOOL OUTPUT TRIMMED");
  });

  it("handles a conversation with no messages", async () => {
    getContext.mockResolvedValue(context({ messages: [] }));

    const result = await readOk();

    expect(result).toMatchObject({ total_messages: 0, returned: 0, messages: [], next_offset: null });
    expect(result.note).toMatch(/no messages/);
  });

  it("returns not-found, no-access and API failures as error results", async () => {
    getContext.mockRejectedValue(new ApiError(404, { error: "Context with id: ctx_x does not exist" }));
    expect(await read({ context_id: "ctx_x" })).toEqual({
      error: expect.stringContaining("no conversation with id 'ctx_x' exists"),
      code: "not_found",
      context_id: "ctx_x",
    });

    getContext.mockRejectedValue(new ApiError(403, { error: "Context does not belong to user" }));
    expect(await read({ context_id: "ctx_x" })).toEqual({
      error: expect.stringContaining("another dashboard user"),
      code: "no_access",
      context_id: "ctx_x",
    });

    getContext.mockRejectedValue(new ApiError(500, { error: "Internal error" }));
    expect(await read({ context_id: "ctx_x" })).toEqual({
      error: "could not load conversation 'ctx_x': Internal error",
      code: "load_failed",
      context_id: "ctx_x",
    });

    getContext.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await read({ context_id: "ctx_x" })).toMatchObject({
      error: "could not load conversation 'ctx_x': Failed to fetch",
      code: "load_failed",
    });

    getContext.mockResolvedValue(undefined);
    expect(await read({ context_id: "ctx_x" })).toMatchObject({ code: "load_failed" });
  });

  it("asks for a context_id instead of calling the API without one", async () => {
    for (const args of [{}, { context_id: "  " }, { context_id: null as unknown as undefined }]) {
      expect(await read(args)).toEqual({
        error: expect.stringContaining("missing a `context_id`"),
        code: "missing_context_id",
      });
    }
    expect(getContext).not.toHaveBeenCalled();
  });

  it("never returns the context's data store, owner ids, call ids or a credential", async () => {
    const result = await readOk({
      context_id: "ctx_1",
      include_tool_io: true,
      include_system_prompt: true,
    });
    const text = JSON.stringify(result);

    for (const secret of [
      "USER-DEFINED-TOKEN",
      "INPUT-API-KEY",
      "OUTPUT-TOKEN",
      "apikey_owner_id",
      "call_abc",
    ]) {
      expect(text).not.toContain(secret);
    }
    for (const key of [
      "user_defined",
      "user_id",
      "org_id",
      "tool_call_id",
      "expires_at",
      "context_percentage",
    ]) {
      expect(text).not.toContain(`"${key}"`);
    }
  });
});

describe("redactCredentials", () => {
  it("blanks values under credential-like names, in JSON and in Python repr", () => {
    expect(redactCredentials('{"api_key": "sk-123", "city": "Perth"}')).toBe(
      '{"api_key": "[redacted]", "city": "Perth"}'
    );
    expect(redactCredentials("{'password': 'hunter2', 'user': 'kim'}")).toBe(
      "{'password': '[redacted]', 'user': 'kim'}"
    );
    expect(redactCredentials('{"refreshToken":"a\\"b","x-client-secret":"s"}')).toBe(
      '{"refreshToken":"[redacted]","x-client-secret":"[redacted]"}'
    );
  });

  it("blanks them inside a JSON string, in a URL and in an auth header", () => {
    expect(redactCredentials('{"body": "{\\"access_token\\": \\"abc\\", \\"n\\": 1}"}')).toBe(
      '{"body": "{\\"access_token\\": \\"[redacted]\\", \\"n\\": 1}"}'
    );
    expect(redactCredentials("GET https://x.example/v1?api_key=abc123&page=2")).toBe(
      "GET https://x.example/v1?api_key=[redacted]&page=2"
    );
    expect(redactCredentials("Authorization: Bearer eyJhbGciOi.payload.sig")).toBe(
      "Authorization: Bearer [redacted]"
    );
    expect(redactCredentials("Authorization: Basic dXNlcjpwYXNz")).toBe("Authorization: Basic [redacted]");
    expect(redactCredentials("sent header Bearer sk-live-4f9a8b7c6d5e4f3a")).toBe(
      "sent header Bearer [redacted]"
    );
  });

  it("blanks a value the text was cut off inside", () => {
    expect(redactCredentials('{"ok": true, "access_token": "abcdef')).toBe(
      '{"ok": true, "access_token": "[redacted]"'
    );
  });

  it("leaves ordinary text and token counts alone", () => {
    const text =
      'I forgot my password. Bearer authentication needs Basic knowledge. {"total_tokens": 1200, "client_id": "c1", "note": "use a token"}';
    expect(redactCredentials(text)).toBe(text);
  });
});

describe("cutText", () => {
  it("returns a text that fits unchanged", () => {
    expect(cutText("hello", 5)).toEqual({ text: "hello", truncated: false });
  });

  it("cuts a longer text and says how much is shown", () => {
    expect(cutText("abcdefghij", 4)).toEqual({
      text: "abcd\n…[truncated: first 4 of 10 characters shown]",
      truncated: true,
    });
  });

  it("marks a text that fits but is itself a shortened copy", () => {
    expect(cutText("abcd", 100, 9_000)).toEqual({
      text: "abcd\n…[truncated: first 4 of 9000 characters shown]",
      truncated: true,
    });
  });

  it("does not end on half of an emoji", () => {
    const { text } = cutText("ab😀cd", 3);
    expect(text.startsWith("ab\n…[truncated: first 2 of 6")).toBe(true);
  });
});

describe("list_default_tools", () => {
  const LONG_DESCRIPTION =
    "Send an email to one recipient. It goes out from the agent address with your agent name as the sender. " +
    "The body is markdown and may contain reply links that post a message back into this conversation when clicked. " +
    "There is a daily sending cap per organization, and when it is reached the tool returns an error instead.";

  function tool(over: Partial<ApiDefaultTool> & Pick<ApiDefaultTool, "tool_id" | "category">): ApiDefaultTool {
    return {
      name: over.tool_id,
      description: `Does ${over.tool_id}.`,
      parameters: {
        type: "object",
        properties: { [`${over.tool_id}_arg`]: { type: "string" } },
      },
      ...over,
    };
  }

  // Deliberately out of display order, as an API could return them. "Events"
  // and "Memory" are the two categories the web app no longer has copy for;
  // an API that has not dropped them yet still returns their tools.
  const TOOLS: ApiDefaultTool[] = [
    tool({ tool_id: "get_page_data", category: "Web Chat", is_client_side_tool: true }),
    tool({ tool_id: "list_emails", category: "Gmail" }),
    tool({ tool_id: "send_ajentify_email", category: "Communication", description: LONG_DESCRIPTION }),
    tool({ tool_id: "brand_new_tool", category: "Brand New" }),
    tool({ tool_id: "list_folder", category: "Filesystem" }),
    tool({ tool_id: "open_file", category: "Filesystem" }),
    tool({ tool_id: "get_time", category: "Utility" }),
    tool({ tool_id: "pass_event", category: "Events", description: "" }),
    tool({ tool_id: "read_memory", category: "Memory" }),
  ];

  it("groups the tools by category, in picker order, with the picker's copy", async () => {
    listDefaultTools.mockResolvedValue({ tools: TOOLS });

    const result = await handlers.list_default_tools({}, ctx("list_default_tools"));

    if ("error" in result) throw new Error(result.error);
    expect(result.detail).toBe("summary");
    expect(result.categories.map((c) => c.category)).toEqual([
      "Utility",
      "Communication",
      "Filesystem",
      "Gmail",
      "Web Chat",
      // Not in the picker's list: after the known ones, in the API's order.
      "Brand New",
      "Events",
      "Memory",
    ]);

    const filesystem = result.categories.find((c) => c.category === "Filesystem")!;
    expect(filesystem.description).toBe(TOOL_CATEGORY_COPY.Filesystem.description);
    expect(filesystem.tool_count).toBe(2);
    expect(filesystem.tools).toEqual([
      { tool_id: "list_folder", name: "list_folder", description: "Does list_folder." },
      { tool_id: "open_file", name: "open_file", description: "Does open_file." },
    ]);

    const communication = result.categories.find((c) => c.category === "Communication")!;
    expect(communication.title).toBe(TOOL_CATEGORY_COPY.Communication.title);
    expect(communication.description).toBe(TOOL_CATEGORY_COPY.Communication.description);

    // A category the web app has no copy for is still listed.
    expect(result.categories.find((c) => c.category === "Brand New")).toMatchObject({
      description: null,
      tool_count: 1,
    });

    expect(result.categories.find((c) => c.category === "Web Chat")!.tools[0]).toMatchObject({
      is_client_side_tool: true,
    });
  });

  it("keeps the overview small: short descriptions and no parameter schemas", async () => {
    listDefaultTools.mockResolvedValue({ tools: TOOLS });

    const result = await handlers.list_default_tools({}, ctx("list_default_tools"));

    if ("error" in result) throw new Error(result.error);
    const text = JSON.stringify(result);
    expect(text).not.toContain('"parameters"');
    expect(text).not.toContain("_arg");
    const email = result.categories
      .flatMap((c) => c.tools)
      .find((t) => t.tool_id === "send_ajentify_email")!;
    expect(email.description.length).toBeLessThanOrEqual(200);
    expect(email.description).toBe(
      "Send an email to one recipient. It goes out from the agent address with your agent name as the sender."
    );
    expect(result.note).toMatch(/`category` or `tool_id`/);
  });

  it("returns full descriptions and parameter schemas for one category", async () => {
    listDefaultTools.mockResolvedValue({ tools: TOOLS });

    const result = await handlers.list_default_tools(
      { category: "communication" },
      ctx("list_default_tools")
    );

    if ("error" in result) throw new Error(result.error);
    expect(result.detail).toBe("full");
    expect(result).not.toHaveProperty("note");
    expect(result.categories).toHaveLength(1);
    expect(result.categories[0]).toMatchObject({
      category: "Communication",
      description: TOOL_CATEGORY_COPY.Communication.description,
      tool_count: 1,
    });
    expect(result.categories[0].tools).toEqual([
      {
        tool_id: "send_ajentify_email",
        name: "send_ajentify_email",
        description: LONG_DESCRIPTION,
        parameters: {
          type: "object",
          properties: { send_ajentify_email_arg: { type: "string" } },
        },
      },
    ]);
  });

  it("returns one tool in full when asked by tool_id", async () => {
    listDefaultTools.mockResolvedValue({ tools: TOOLS });

    const result = await handlers.list_default_tools(
      { tool_id: "open_file", category: "Gmail" },
      ctx("list_default_tools")
    );

    if ("error" in result) throw new Error(result.error);
    expect(result.detail).toBe("full");
    expect(result.categories.map((c) => c.category)).toEqual(["Filesystem"]);
    // The category still reports how many tools it has in total.
    expect(result.categories[0].tool_count).toBe(2);
    expect(result.categories[0].tools.map((t) => t.tool_id)).toEqual(["open_file"]);
    expect(result.categories[0].tools[0]).toHaveProperty("parameters");
  });

  it("answers an unknown category or tool with the categories that exist", async () => {
    listDefaultTools.mockResolvedValue({ tools: TOOLS });

    const byCategory = await handlers.list_default_tools({ category: "Jira" }, ctx("list_default_tools"));
    const byTool = await handlers.list_default_tools({ tool_id: "nope" }, ctx("list_default_tools"));

    for (const result of [byCategory, byTool]) {
      if (!("error" in result)) throw new Error("expected an error result");
      expect(result.available_categories).toContain("Filesystem");
      expect(result).not.toHaveProperty("categories");
    }
  });

  it("lists a removed category an older API still returns like any unknown one: no copy, no mark", async () => {
    listDefaultTools.mockResolvedValue({ tools: TOOLS });

    const result = await handlers.list_default_tools({}, ctx("list_default_tools"));

    if ("error" in result) throw new Error(result.error);
    expect(result.categories.find((c) => c.category === "Events")).toEqual({
      category: "Events",
      description: null,
      tool_count: 1,
      tools: [{ tool_id: "pass_event", name: "pass_event", description: "" }],
    });
    expect(result.categories.find((c) => c.category === "Memory")).toEqual({
      category: "Memory",
      description: null,
      tool_count: 1,
      tools: [{ tool_id: "read_memory", name: "read_memory", description: "Does read_memory." }],
    });
    expect(JSON.stringify(result)).not.toMatch(/retiring|Being removed/);

    // It can still be opened by name, as any category the API returns can.
    const full = await handlers.list_default_tools({ category: "Memory" }, ctx("list_default_tools"));
    if ("error" in full) throw new Error(full.error);
    expect(full.categories.map((c) => c.category)).toEqual(["Memory"]);
    expect(full.categories[0].description).toBeNull();
  });

  it("describes the Web Chat category by the recommended tools, and says get_page_data still works", () => {
    const { description } = TOOL_CATEGORY_COPY["Web Chat"];
    for (const id of ["get_page_state", "get_page_actions", "do_page_action", "navigate", "get_page_data"]) {
      expect(description, id).toContain(id);
    }
    // The pair comes first; the combined read is the older alternative.
    expect(description.indexOf("get_page_state")).toBeLessThan(description.indexOf("get_page_data"));
    expect(description).toMatch(/get_page_data is the older combined read: .* still works/);
    expect(description).toContain("useGetPageData");
  });

  it("lists only the categories the API returns", () => {
    const result = buildDefaultToolsResult(
      TOOLS.filter((t) => t.category !== "Memory" && t.category !== "Events")
    );
    if ("error" in result) throw new Error(result.error);
    expect(result.categories.map((c) => c.category)).toEqual([
      "Utility",
      "Communication",
      "Filesystem",
      "Gmail",
      "Web Chat",
      "Brand New",
    ]);
  });
});

describe("list_models", () => {
  const row = (model: string, over: Record<string, unknown> = {}) => ({
    model,
    model_provider: "openai",
    input_token_cost: 2,
    output_token_cost: 8,
    context_window_size: 128_000,
    ...over,
  });

  it("says of each model whether it is a messaging or a voice model", async () => {
    useModelsStore.setState({
      data: [
        row("gpt-5"),
        row("gpt-realtime-2.1", { is_realtime: true, audio_input_token_cost: 32 }),
        row("claude-sonnet", { model_provider: "anthropic", is_realtime: false }),
      ],
      loaded: true,
    });

    const result = (await handlers.list_models({}, ctx("list_models"))) as Array<
      Record<string, unknown>
    >;

    expect(result.map((m) => [m.model, m.kind])).toEqual([
      ["gpt-5", "messaging"],
      ["gpt-realtime-2.1", "voice"],
      ["claude-sonnet", "messaging"],
    ]);
    // The rest of each row is passed on as the API sent it.
    expect(result[1]).toMatchObject({
      model_provider: "openai",
      input_token_cost: 2,
      audio_input_token_cost: 32,
      is_realtime: true,
    });
    useModelsStore.getState().reset();
  });

  it("leaves out models their provider has shut down, of either kind", async () => {
    useModelsStore.setState({
      data: [
        row("gpt-5"),
        row("gpt-3.5-turbo", { is_decommissioned: true }),
        row("gpt-realtime", { is_realtime: true, is_decommissioned: true }),
      ],
      loaded: true,
    });

    const result = (await handlers.list_models({}, ctx("list_models"))) as Array<{ model: string }>;

    expect(result.map((m) => m.model)).toEqual(["gpt-5"]);
    useModelsStore.getState().reset();
  });
});

describe("summarizeToolDescription", () => {
  it("returns a short description unchanged, with whitespace collapsed", () => {
    expect(summarizeToolDescription("  Reads\n   a file.  ")).toBe("Reads a file.");
    expect(summarizeToolDescription(null)).toBe("");
  });

  it("keeps whole leading sentences that fit", () => {
    const text = "First sentence. Second sentence is here. Third sentence pushes it over the limit.";
    expect(summarizeToolDescription(text, 45)).toBe("First sentence. Second sentence is here.");
  });

  it("does not split inside an address or a number", () => {
    const text = "Sends from agent@ajentify.com at version 1.5 of the mailer. " + "x".repeat(200);
    expect(summarizeToolDescription(text, 80)).toBe(
      "Sends from agent@ajentify.com at version 1.5 of the mailer."
    );
  });

  it("cuts a single over-long sentence with an ellipsis", () => {
    const out = summarizeToolDescription("word ".repeat(100), 50);
    expect(out.length).toBeLessThanOrEqual(50);
    expect(out.endsWith("…")).toBe(true);
  });
});
