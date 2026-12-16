// --- Connect server URL ---
// We store one base URL (no path suffix). The chat SDK's `websocketUrl` is
// `${base}/ws`. Voice calls run through the same SDK, which derives their
// socket from `websocketUrl` (it drops the trailing `/ws` and appends
// `/ws-realtime`), so there is no separate voice URL. When the variable is
// unset the SDK uses its built-in production host for both.
const TSS_BASE =
  process.env.NEXT_PUBLIC_TOKEN_STREAMING_URL?.replace(/\/$/, "") || "";

/** `/ws` URL for the chat SDK's `websocketUrl`. Undefined → SDK default. */
export function chatWebsocketUrl(): string | undefined {
  return TSS_BASE ? `${TSS_BASE}/ws` : undefined;
}
