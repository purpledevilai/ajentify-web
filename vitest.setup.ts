import "@testing-library/jest-dom/vitest";

process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.test.invalid";
process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";

// No test may open a real socket. The chat SDK dials the production connect
// server when it is given no URL, and Node has a working `WebSocket`, so a
// test that runs the real SDK without a stand-in would reach it. Tests that
// need a socket replace this one (`vi.stubGlobal("WebSocket", …)`, or the
// SDK's `WebSocketImpl` option); `vi.unstubAllGlobals()` puts this one back.
class NoRealWebSocket {
  constructor(url: string | URL) {
    throw new Error(`A test tried to open a real WebSocket to ${String(url)}`);
  }
}
(globalThis as unknown as { WebSocket: unknown }).WebSocket = NoRealWebSocket;
