import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { DiscoverMcpResponse } from "@/types/api";

vi.mock("@/lib/api/mcp-connections", () => ({ mcpConnectionsApi: {} }));

import { popMcpPkce, startMcpOAuth } from "../connect";

const DISCOVERY: DiscoverMcpResponse = {
  requires_auth: true,
  authorization_endpoint: "https://auth.tracker.example/authorize",
  token_endpoint: "https://auth.tracker.example/token",
  client_id: "cid_tracker",
  issuer: "https://auth.tracker.example",
  resource: "https://mcp.tracker.example/mcp",
  scope: "read",
};

describe("startMcpOAuth", () => {
  const realLocation = window.location;
  let wentTo: string | null;

  beforeEach(() => {
    sessionStorage.clear();
    wentTo = null;
    // jsdom does not navigate; record where the browser was sent instead.
    Object.defineProperty(window, "location", {
      configurable: true,
      value: {
        get href() {
          return "https://app.example/app/mcp-connections/m_tracker";
        },
        set href(url: string) {
          wentTo = url;
        },
      },
    });
  });
  afterEach(() => {
    Object.defineProperty(window, "location", { configurable: true, value: realLocation });
  });

  it("a new connection's sign-in carries no connection id", async () => {
    await startMcpOAuth({ name: "Tracker", mcpUrl: "https://mcp.tracker.example/mcp", discovery: DISCOVERY });

    const stashed = popMcpPkce();
    expect(stashed).toMatchObject({ name: "Tracker", mcpUrl: "https://mcp.tracker.example/mcp", clientId: "cid_tracker" });
    expect(stashed?.mcpConnectionId ?? null).toBeNull();
  });

  it("a reconnect remembers which connection is signing in again, for the callback to renew", async () => {
    await startMcpOAuth({
      name: "Tracker",
      mcpUrl: "https://mcp.tracker.example/mcp",
      discovery: DISCOVERY,
      mcpConnectionId: "m_tracker",
    });

    const stashed = popMcpPkce();
    expect(stashed?.mcpConnectionId).toBe("m_tracker");
    // The provider is sent the same `state` the callback will check.
    const url = new URL(wentTo!);
    expect(url.origin + url.pathname).toBe("https://auth.tracker.example/authorize");
    expect(url.searchParams.get("state")).toBe(stashed?.state);
    // Our own bookkeeping never goes to the provider.
    expect(wentTo).not.toContain("m_tracker");
  });

  it("the stash is read once", async () => {
    await startMcpOAuth({ name: "Tracker", mcpUrl: "https://mcp.tracker.example/mcp", discovery: DISCOVERY, mcpConnectionId: "m_tracker" });
    expect(popMcpPkce()).not.toBeNull();
    expect(popMcpPkce()).toBeNull();
  });
});
