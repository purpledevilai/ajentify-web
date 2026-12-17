import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";

/**
 * The dashboard's hard load of `/app/agents`, end to end: the real layout,
 * `useRequireAuth`, the auth and org stores, the thirteen list stores, the
 * API modules and the HTTP client, over a `fetch` that records every request.
 * Only the chrome around the page is stubbed.
 *
 * Run with `BOOT_SEQUENCE_LOG=1` to print the recorded sequence.
 */

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/app/agents",
}));
vi.mock("@ajentify/chat", () => ({
  useGetPageData: () => {},
  useDoPageAction: () => {},
}));
vi.mock("@/components/blocks/sidebar-nav", () => ({
  SidebarNav: () => <aside data-testid="sidebar" />,
}));
vi.mock("@/components/blocks/top-bar", () => ({
  TopBar: () => <header data-testid="top-bar" />,
}));
vi.mock("@/components/chat/aj-chat-shell", () => ({
  AjChatProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AjChatPanel: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import DashboardLayout from "../layout";
import AgentsPage from "../app/agents/page";
import { useAuthStore } from "@/lib/stores/auth-store";
import { useOrgStore } from "@/lib/stores/org-store";
import { resetAllStores } from "@/lib/stores/registry";

const USER = {
  id: "u1",
  email: "ada@example.com",
  first_name: "Ada",
  last_name: "Lovelace",
  organizations: [
    { id: "o1", name: "Acme" },
    { id: "o2", name: "Globex" },
  ],
};

const AGENT = {
  agent_id: "a1",
  agent_name: "Concierge",
  agent_description: "",
  prompt: "",
  org_id: "o1",
  is_public: false,
  tools: ["t1"],
  mcp_connections: [],
  initialize_tool_id: null,
  created_at: 1,
  updated_at: 1,
};

/** Path -> response body. Every list the dashboard can ask for on a hard load. */
const BODIES: Record<string, unknown> = {
  "/refresh": { access_token: "token", user: USER },
  "/user": USER,
  "/agents": { agents: [AGENT] },
  "/tools": { tools: [] },
  "/parameter-definitions": { parameter_definitions: [] },
  "/models": { models: [] },
  "/default-tools": { tools: [] },
  "/api-keys": { api_keys: [] },
  "/data-windows": { data_windows: [] },
  "/integrations": { integrations: [] },
  "/json-documents": { json_documents: [] },
  "/filesystems": { filesystems: [] },
  "/stages": { stages: [] },
  "/sres": { sres: [] },
  "/mcp-connections": { mcp_connections: [] },
};

const LIST_PATHS = Object.keys(BODIES).filter((p) => p !== "/refresh" && p !== "/user");

/** What the agents list page itself asks for: its three lists and their dependencies. */
const AGENTS_PAGE_PATHS = ["/agents", "/tools", "/parameter-definitions", "/models", "/stages"];

/** Every answer takes this long, so overlapping requests are visibly in flight together. */
const LATENCY_MS = 25;
/** Per-path overrides of `LATENCY_MS`, for a test that holds some answers back. */
let latency: Record<string, number> = {};

interface Recorded {
  method: string;
  path: string;
  /** The `org_id` the request was made for, when it carries one. */
  orgId: string | null;
  /** ms since the first request. */
  start: number;
  end: number | null;
  /** Requests in flight right after this one started, itself included. */
  inFlight: number;
}

let recorded: Recorded[] = [];
let inFlight = 0;
let t0: number | null = null;

function installRecordingFetch() {
  recorded = [];
  inFlight = 0;
  t0 = null;
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      const path = url.pathname;
      const now = performance.now();
      t0 ??= now;
      inFlight += 1;
      const entry: Recorded = {
        method: init?.method ?? "GET",
        path,
        orgId: url.searchParams.get("org_id"),
        start: Math.round(now - t0),
        end: null,
        inFlight,
      };
      recorded.push(entry);
      return new Promise<Response>((resolve) => {
        setTimeout(() => {
          inFlight -= 1;
          entry.end = Math.round(performance.now() - (t0 ?? 0));
          const body = BODIES[path];
          resolve(
            body === undefined
              ? new Response("{}", { status: 404 })
              : new Response(JSON.stringify(body), {
                  status: 200,
                  headers: { "Content-Type": "application/json" },
                })
          );
        }, latency[path] ?? LATENCY_MS);
      });
    })
  );
}

function describeSequence(): string {
  return recorded
    .map(
      (r) =>
        `+${String(r.start).padStart(4)} ms  ${r.method.padEnd(4)} ${r.path.padEnd(24)} in flight: ${r.inFlight}`
    )
    .join("\n");
}

/** Resolves once every list has been requested and answered. */
async function allListsAnswered() {
  await waitFor(
    () => {
      const done = new Set(recorded.filter((r) => r.end !== null).map((r) => r.path));
      for (const p of LIST_PATHS) expect(done).toContain(p);
    },
    { timeout: 4000 }
  );
}

beforeEach(() => {
  latency = {};
  installRecordingFetch();
  resetAllStores();
  useAuthStore.setState({
    accessToken: null,
    user: null,
    bootstrapping: false,
    bootstrapped: false,
  });
  // A returning browser: the active organization was persisted by an earlier visit.
  useOrgStore.setState({ organizations: [], activeOrgId: "o1" });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("hard load of /app/agents", () => {
  it("refreshes, then asks for what the page shows, then loads the rest two at a time", async () => {
    render(
      <DashboardLayout>
        <AgentsPage />
      </DashboardLayout>
    );

    // The page's own content arrives...
    await screen.findByText("Concierge");
    // ...and, quietly afterwards, every other list.
    await allListsAnswered();

    if (process.env.BOOT_SEQUENCE_LOG) {
      console.log(`\nBoot sequence, /app/agents\n${describeSequence()}\n`);
    }

    // 1. One request to start with, and nothing else until it has answered.
    const [refresh, ...rest] = recorded;
    expect(refresh).toMatchObject({ method: "POST", path: "/refresh", inFlight: 1 });
    for (const r of rest) expect(r.start).toBeGreaterThanOrEqual(refresh.end!);

    // 2. Bootstrap is that one request: `/user` is not read again.
    expect(recorded.map((r) => r.path)).not.toContain("/user");

    // 3. Every list exactly once.
    expect(rest.map((r) => r.path).sort()).toEqual([...LIST_PATHS].sort());

    // 4. The page's own requests are the first ones out, together: all of them
    //    are issued before any of them has answered, and nothing else is.
    const firstAnswer = Math.min(...rest.map((r) => r.end!));
    const firstWave = rest.filter((r) => r.start < firstAnswer);
    expect(firstWave.map((r) => r.path).sort()).toEqual([...AGENTS_PAGE_PATHS].sort());
    expect(rest.slice(0, AGENTS_PAGE_PATHS.length)).toEqual(firstWave);
    expect(firstWave[0].path).toBe("/agents");

    // 5. The rest is background work: it starts only after the page's requests
    //    have answered, and never has more than two requests in flight.
    const lastOfFirstWave = Math.max(...firstWave.map((r) => r.end!));
    const background = rest.slice(firstWave.length);
    expect(background).toHaveLength(LIST_PATHS.length - AGENTS_PAGE_PATHS.length);
    for (const r of background) {
      expect(r.start).toBeGreaterThanOrEqual(lastOfFirstWave);
      expect(r.inFlight).toBeLessThanOrEqual(2);
    }
  });

  it("shows the agents as soon as /agents answers, while its dependencies are still in flight", async () => {
    // The lists the agents store depends on are slow; `/agents` is not.
    latency = { "/tools": 500, "/parameter-definitions": 500, "/models": 500 };

    render(
      <DashboardLayout>
        <AgentsPage />
      </DashboardLayout>
    );
    await screen.findByText("Concierge");

    const byPath = (p: string) => recorded.find((r) => r.path === p)!;
    expect(byPath("/agents").end).not.toBeNull();
    for (const p of ["/tools", "/parameter-definitions", "/models"]) {
      expect(byPath(p).end).toBeNull();
    }
    // Nothing but /refresh and the page's own requests has gone out.
    expect(recorded.map((r) => r.path)).toEqual(["/refresh", ...AGENTS_PAGE_PATHS]);

    await allListsAnswered();
    if (process.env.BOOT_SEQUENCE_LOG) {
      console.log(`\nBoot sequence, /app/agents, slow dependencies\n${describeSequence()}\n`);
    }

    // The warm-up held back while the page's slow requests were in flight
    // (its idle wait was long over), and kept to two at a time afterwards.
    const background = recorded.slice(1 + AGENTS_PAGE_PATHS.length);
    const slowAnswered = Math.max(
      ...["/tools", "/parameter-definitions", "/models"].map((p) => byPath(p).end!)
    );
    for (const r of background) {
      expect(r.start).toBeGreaterThanOrEqual(slowAnswered);
      expect(r.inFlight).toBeLessThanOrEqual(2);
    }
  });

  it("after an org switch: the page's lists for the new org first, then the rest two at a time", async () => {
    render(
      <DashboardLayout>
        <AgentsPage />
      </DashboardLayout>
    );
    await allListsAnswered();
    const before = recorded.length;

    act(() => useOrgStore.getState().setActiveOrg("o2"));
    await waitFor(
      () => {
        const done = recorded.slice(before).filter((r) => r.end !== null);
        expect(done).toHaveLength(LIST_PATHS.length);
      },
      { timeout: 4000 }
    );
    const after = recorded.slice(before);
    if (process.env.BOOT_SEQUENCE_LOG) {
      console.log(`\nBoot sequence, org switch on /app/agents\n${describeSequence()}\n`);
    }

    // No second bootstrap, every list once, and nothing for the old org.
    expect(after.map((r) => r.path).sort()).toEqual([...LIST_PATHS].sort());
    expect(after.filter((r) => r.orgId !== null).every((r) => r.orgId === "o2")).toBe(true);

    const firstAnswer = Math.min(...after.map((r) => r.end!));
    const firstWave = after.filter((r) => r.start < firstAnswer);
    expect(firstWave.map((r) => r.path).sort()).toEqual([...AGENTS_PAGE_PATHS].sort());
    for (const r of after.slice(firstWave.length)) {
      expect(r.inFlight).toBeLessThanOrEqual(2);
    }
  });
});
