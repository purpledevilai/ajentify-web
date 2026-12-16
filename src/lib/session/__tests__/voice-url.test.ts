import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createStores, type CreateStoresOptions } from "@ajentify/chat";

/**
 * No chat surface passes `voice.url`: the SDK derives the voice socket from
 * `websocketUrl`, which this app builds with `chatWebsocketUrl()` from
 * `NEXT_PUBLIC_TOKEN_STREAMING_URL`. These tests run the SDK's own derivation
 * (the real `createStores`, as `AjentifyProvider` calls it) on that value and
 * read the base URL the voice client is created with. The client appends
 * `/ws-realtime` to it (`aj-voice-call.test.tsx` sees the full URL on the socket).
 */

type RealtimeFactory = NonNullable<NonNullable<CreateStoresOptions["voice"]>["createRealtimeStore"]>;

/**
 * Stands in for `WebSocket` and never opens: these tests name real hosts, and
 * nothing here may reach them. It records the URL the SDK would have dialled.
 */
class NeverOpens {
  static urls: string[] = [];
  readyState = 0;
  onopen = null;
  onclose = null;
  onmessage = null;
  onerror = null;
  constructor(url: string) {
    NeverOpens.urls.push(url);
  }
  send() {}
  close() {
    this.readyState = 3;
  }
}

/** The URLs a call is started with, for a given value of the env variable. */
async function voiceUrlsFor(env: string | undefined): Promise<{
  /** What this app passes as `websocketUrl`. */
  websocketUrl: string | undefined;
  /** The connect base URL the voice client is created with. */
  voiceBaseUrl: string | undefined;
  /** The text socket the SDK goes back to after the call. */
  textSocketUrl: string | undefined;
}> {
  vi.resetModules();
  NeverOpens.urls = [];
  if (env === undefined) vi.stubEnv("NEXT_PUBLIC_TOKEN_STREAMING_URL", "");
  else vi.stubEnv("NEXT_PUBLIC_TOKEN_STREAMING_URL", env);
  const { chatWebsocketUrl } = await import("../start-agent-session");
  const websocketUrl = chatWebsocketUrl();

  const seen: Array<string | undefined> = [];
  // Records what the SDK asks for, then fails the call: no voice client exists.
  const createRealtimeStore = ((options: { tokenStreamingServerUrl?: string }) => {
    seen.push(options.tokenStreamingServerUrl);
    throw new Error("stop here");
  }) as unknown as RealtimeFactory;

  const stores = createStores({
    onAjentifyProxyRequest: async (request) => {
      if (request.type === "create_context") return { context_id: "ctx_1", agent_id: "a1" };
      if (request.type === "generate_access_token") return { token: "t" };
      return {};
    },
    storage: null,
    websocketUrl,
    WebSocketImpl: NeverOpens as unknown as typeof WebSocket,
    reconnect: { maxAttempts: 0 },
    // Exactly what the chat surfaces pass: enabled, no url.
    voice: { enabled: true, createRealtimeStore, isSupported: () => true },
    onError: () => {},
  });
  await stores.currentContext.getState().startNewContext();
  // Not awaited: after the failed call the SDK reconnects the text socket,
  // which here never opens.
  void stores.voiceCall.getState().start();
  await vi.waitFor(() => expect(NeverOpens.urls).toHaveLength(1));
  stores.currentContext.getState().disconnect();
  return { websocketUrl, voiceBaseUrl: seen[0], textSocketUrl: NeverOpens.urls[0] };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("voice socket URL, derived by the SDK from chatWebsocketUrl()", () => {
  it("staging: wss://connect.staging.ajentify.com", async () => {
    const r = await voiceUrlsFor("wss://connect.staging.ajentify.com");
    expect(r.websocketUrl).toBe("wss://connect.staging.ajentify.com/ws");
    expect(r.voiceBaseUrl).toBe("wss://connect.staging.ajentify.com");
    expect(r.textSocketUrl).toBe("wss://connect.staging.ajentify.com/ws");
  });

  it("staging with a trailing slash in the variable", async () => {
    const r = await voiceUrlsFor("wss://connect.staging.ajentify.com/");
    expect(r.websocketUrl).toBe("wss://connect.staging.ajentify.com/ws");
    expect(r.voiceBaseUrl).toBe("wss://connect.staging.ajentify.com");
  });

  it("production: variable unset, the SDK's default host for both sockets", async () => {
    const r = await voiceUrlsFor(undefined);
    expect(r.websocketUrl).toBeUndefined();
    expect(r.voiceBaseUrl).toBe("wss://connect.ajentify.com");
    expect(r.textSocketUrl).toBe("wss://connect.ajentify.com/ws");
  });
});

describe("the SDK's --aj-success token (the green On call dot)", () => {
  // The shadcn `themeBridge` the chat surfaces use has no entry for it and the
  // app has no success colour of its own to map, so the dot uses the SDK's
  // values. They must exist for light and for the `.dark` class this app's
  // theme switch sets (`next-themes`, `attribute="class"`).
  const css = readFileSync(
    path.join(process.cwd(), "node_modules/@ajentify/chat/dist/styles.css"),
    "utf8"
  );
  const block = (selector: RegExp) => css.match(selector)?.[1] ?? "";

  it("has a light value on :root and a dark value under .dark", () => {
    expect(block(/:root\s*\{([^}]*)\}/)).toMatch(/--aj-success:\s*#16a34a/);
    expect(block(/\.dark,[^{]*\{([^}]*)\}/)).toMatch(/--aj-success:\s*#22c55e/);
  });
});
