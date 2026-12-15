import { describe, expect, it } from "vitest";
import type { ApiMcpConnection } from "@/types/api";

import {
  MCP_SUMMARY_TOOL_DESCRIPTION_MAX_CHARS,
  shortDescription,
  toMcpConnectionSummary,
} from "../summaries";

function connection(over: Partial<ApiMcpConnection> = {}): ApiMcpConnection {
  return {
    mcp_connection_id: "mcp-1",
    org_id: "org-1",
    name: "Linear",
    mcp_url: "https://mcp.example.com/mcp?key=sk-secret",
    requires_auth: true,
    access_token: "at-secret",
    refresh_token: "rt-secret",
    token_endpoint: "https://auth.example.com/token",
    client_id: "client-1",
    issuer: "https://auth.example.com",
    selected_tools: [],
    created_at: 1,
    updated_at: 2,
    ...over,
  } as ApiMcpConnection;
}

describe("shortDescription", () => {
  it("gives null for nothing and puts the text on one line", () => {
    expect(shortDescription(null)).toBeNull();
    expect(shortDescription("  \n ")).toBeNull();
    expect(shortDescription("Search\n  mail   threads.")).toBe("Search mail threads.");
  });

  it("cuts at the limit and marks the cut", () => {
    const long = "word ".repeat(200);
    const cut = shortDescription(long)!;
    expect(cut.length).toBeLessThanOrEqual(MCP_SUMMARY_TOOL_DESCRIPTION_MAX_CHARS);
    expect(cut.endsWith("…")).toBe(true);
    expect(shortDescription("x".repeat(MCP_SUMMARY_TOOL_DESCRIPTION_MAX_CHARS))).toBe(
      "x".repeat(MCP_SUMMARY_TOOL_DESCRIPTION_MAX_CHARS)
    );
  });
});

describe("toMcpConnectionSummary", () => {
  it("leaves out the OAuth material and everything of the URL but its host", () => {
    const text = JSON.stringify(toMcpConnectionSummary(connection()));
    for (const secret of ["sk-secret", "at-secret", "rt-secret", "client-1", "auth.example.com"]) {
      expect(text).not.toContain(secret);
    }
    expect(toMcpConnectionSummary(connection()).mcp_host).toBe("mcp.example.com");
  });

  it("stays small for a server with many long tool descriptions", () => {
    const selected_tools = Array.from({ length: 40 }, (_, i) => ({
      name: `tool_${i}`,
      description: "A very long description of what this tool does. ".repeat(60),
      input_schema: { type: "object", properties: { q: { type: "string" } } },
    }));
    const summary = toMcpConnectionSummary(connection({ selected_tools } as Partial<ApiMcpConnection>));
    expect(summary.selected_tools).toHaveLength(40);
    for (const tool of summary.selected_tools) {
      expect(Object.keys(tool)).toEqual(["name", "description"]);
      expect(tool.description!.length).toBeLessThanOrEqual(MCP_SUMMARY_TOOL_DESCRIPTION_MAX_CHARS);
    }
    // 40 tools with 2,880-character descriptions were about 117 KB uncut.
    expect(JSON.stringify(summary).length).toBeLessThan(15_000);
  });
});
