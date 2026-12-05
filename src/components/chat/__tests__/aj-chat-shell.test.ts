import { describe, it, expect, vi, beforeEach } from "vitest";
import type {
  ApiAgent,
  ApiDefaultTool,
  ApiFilesystem,
  ApiMcpConnection,
  ApiPhoneNumber,
  ApiSchedule,
} from "@/types/api";

const listMcp = vi.fn();
const listPhoneNumbers = vi.fn();
const listFilesystems = vi.fn();
const listSchedules = vi.fn();
const listDefaultTools = vi.fn();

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
  buildDefaultToolsResult,
  createAjToolHandlers,
  summarizeToolDescription,
} from "../aj-chat-shell";
import { TOOL_CATEGORY_COPY } from "@/lib/constants/default-tool-categories";
import { useAgentsStore } from "@/lib/stores/agents-store";
import { useDefaultToolsStore } from "@/lib/stores/default-tools-store";
import { useFilesystemsStore } from "@/lib/stores/filesystems-store";
import { useMcpConnectionsStore } from "@/lib/stores/mcp-connections-store";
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
  for (const mock of [listMcp, listPhoneNumbers, listFilesystems, listSchedules, listDefaultTools, navigateTo]) {
    mock.mockReset();
  }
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
