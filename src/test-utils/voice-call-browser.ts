import { vi } from "vitest";

/**
 * Test double for everything a voice call through `@ajentify/chat` needs from
 * the browser and the network, so a test can run the real SDK (provider,
 * stores, `ChatView`, `useVoiceCall`) end to end in jsdom:
 *
 *   - `WebSocket`: a connect server that accepts `connect_to_context` on `/ws`
 *     and `connect_to_realtime_context` on `/ws-realtime`, and records every
 *     frame it is sent;
 *   - `RTCPeerConnection` and `navigator.mediaDevices.getUserMedia`: a peer
 *     connection that connects at once and a microphone with one track.
 *
 * It makes no sound and opens no socket. What it proves is the wiring: which
 * URL a call goes to, that it starts, and that it is torn down.
 */

type Frame = { method?: string; id?: string | null; params?: Record<string, unknown> };

export class FakeConnectSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeConnectSocket[] = [];

  readyState = 0;
  onopen: ((e: unknown) => void) | null = null;
  onclose: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  /** Every frame the client sent, in order. */
  sent: Frame[] = [];

  constructor(public url: string) {
    super();
    FakeConnectSocket.instances.push(this);
    queueMicrotask(() => {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      this.onopen?.({});
      this.dispatchEvent(new Event("open"));
    });
  }

  /** The voice socket (`/ws-realtime`), as opposed to the chat's `/ws`. */
  get isVoice(): boolean {
    return this.url.endsWith("/ws-realtime");
  }

  get closed(): boolean {
    return this.readyState === 3;
  }

  /** The server pushing a frame (a notification, or a reply). */
  push(frame: Record<string, unknown>): void {
    if (this.readyState !== 1) return;
    const data = JSON.stringify(frame);
    this.onmessage?.({ data });
    this.dispatchEvent(new MessageEvent("message", { data }));
  }

  send(raw: string): void {
    const frame = JSON.parse(raw) as Frame;
    this.sent.push(frame);
    if (!frame.id) return;
    if (frame.method === "connect_to_context") {
      queueMicrotask(() =>
        this.push({
          id: frame.id,
          result: { success: true, agent: { agent_id: "agent_1", agent_name: "Test agent" } },
        })
      );
    } else if (frame.method === "connect_to_realtime_context") {
      queueMicrotask(() => this.push({ id: frame.id, result: { sdp_answer: "v=0 answer" } }));
    }
  }

  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    queueMicrotask(() => {
      const event = { code: 1000, reason: "", wasClean: true };
      this.onclose?.(event);
      this.dispatchEvent(new Event("close"));
    });
  }

  sentMethods(): string[] {
    return this.sent.map((f) => f.method ?? "");
  }
}

export class FakePeerConnection extends EventTarget {
  static instances: FakePeerConnection[] = [];
  iceGatheringState = "complete";
  connectionState = "new";
  localDescription: { type: string; sdp: string } | null = null;
  ontrack: ((e: unknown) => void) | null = null;
  closed = false;

  constructor() {
    super();
    FakePeerConnection.instances.push(this);
  }
  addTrack(): void {}
  addTransceiver(): void {}
  async createOffer() {
    return { type: "offer", sdp: "v=0 offer" };
  }
  async setLocalDescription(description: { type: string; sdp: string }) {
    this.localDescription = description;
  }
  async setRemoteDescription() {
    this.connectionState = "connected";
    this.dispatchEvent(new Event("connectionstatechange"));
  }
  close(): void {
    this.closed = true;
    this.connectionState = "closed";
  }
}

export interface FakeMicrophoneTrack {
  enabled: boolean;
  stopped: boolean;
  stop: () => void;
}

export interface VoiceCallBrowser {
  /** Every socket opened since `install`, chat and voice. */
  sockets: () => FakeConnectSocket[];
  /** The voice sockets (`/ws-realtime`), in the order they were opened. */
  voiceSockets: () => FakeConnectSocket[];
  /** The chat sockets (`/ws`), in the order they were opened. */
  chatSockets: () => FakeConnectSocket[];
  peerConnections: () => FakePeerConnection[];
  /** One per `getUserMedia()` call. */
  microphones: FakeMicrophoneTrack[];
  /** True while a call is up on the wire: an open voice socket and a live microphone. */
  callIsLive: () => boolean;
  uninstall: () => void;
}

/**
 * Replace `WebSocket`, `RTCPeerConnection` and the microphone for one test.
 * Call `uninstall()` (or `vi.unstubAllGlobals()` plus it) afterwards.
 */
export function installVoiceCallBrowser(): VoiceCallBrowser {
  FakeConnectSocket.instances = [];
  FakePeerConnection.instances = [];
  const microphones: FakeMicrophoneTrack[] = [];

  vi.stubGlobal("WebSocket", FakeConnectSocket);
  vi.stubGlobal("RTCPeerConnection", FakePeerConnection);

  const previousMediaDevices = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async () => {
        const track: FakeMicrophoneTrack = {
          enabled: true,
          stopped: false,
          stop() {
            track.stopped = true;
          },
        };
        microphones.push(track);
        return { getTracks: () => [track], getAudioTracks: () => [track] };
      },
    },
  });

  const sockets = () => FakeConnectSocket.instances;
  const voiceSockets = () => sockets().filter((s) => s.isVoice);
  return {
    sockets,
    voiceSockets,
    chatSockets: () => sockets().filter((s) => !s.isVoice),
    peerConnections: () => FakePeerConnection.instances,
    microphones,
    callIsLive: () =>
      voiceSockets().some((s) => s.readyState === 1) && microphones.some((m) => !m.stopped),
    uninstall: () => {
      vi.unstubAllGlobals();
      if (previousMediaDevices) {
        Object.defineProperty(navigator, "mediaDevices", previousMediaDevices);
      } else {
        delete (navigator as unknown as { mediaDevices?: unknown }).mediaDevices;
      }
    },
  };
}
