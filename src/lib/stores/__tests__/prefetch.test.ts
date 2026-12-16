import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createListStore } from "../store-factory";
import {
  runWarmup,
  scheduleBackgroundWarmup,
  WARMUP_CONCURRENCY,
  WARMUP_FALLBACK_DELAY_MS,
  WARMUP_IDLE_TIMEOUT_MS,
  WARMUP_STEPS,
  type WarmupStep,
} from "../prefetch";
import { resetAllStores } from "../registry";
import { useAuthStore } from "../auth-store";
import { useOrgStore } from "../org-store";

interface Row {
  id: string;
}

type RowStore = ReturnType<typeof createListStore<Row, "id">>;

/** Lets every already-settled promise run its continuations. */
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * List stores whose requests the test answers by hand, with a count of how
 * many are in flight and the most that ever were.
 */
function harness() {
  const calls: string[] = [];
  const open = new Map<string, { resolve: (rows: Row[]) => void; reject: (e: Error) => void }>();
  let inFlight = 0;
  let maxInFlight = 0;

  function store(name: string, dependsOn: RowStore[] = []): RowStore {
    return createListStore<Row, "id">({
      name,
      idKey: "id",
      fetcher: () => {
        calls.push(name);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        return new Promise<Row[]>((resolve, reject) => {
          open.set(name, {
            resolve: (rows) => {
              inFlight -= 1;
              open.delete(name);
              resolve(rows);
            },
            reject: (e) => {
              inFlight -= 1;
              open.delete(name);
              reject(e);
            },
          });
        });
      },
      dependencies: dependsOn.map((d) => ({
        ensureLoaded: () => d.getState().ensureLoaded(),
      })),
    });
  }

  return {
    store,
    calls,
    /** Names of the requests in flight, in the order they were issued. */
    pending: () => [...open.keys()],
    maxInFlight: () => maxInFlight,
    async answer(name: string) {
      open.get(name)!.resolve([{ id: name }]);
      await flush();
    },
    async fail(name: string) {
      open.get(name)!.reject(new Error(`${name} down`));
      await flush();
    },
    /** Answers whatever is in flight, one request at a time, until nothing is. */
    async drain() {
      for (let guard = 0; open.size > 0 && guard < 100; guard++) {
        await this.answer([...open.keys()][0]);
      }
    },
  };
}

describe("runWarmup", () => {
  it("loads every store in order, never more than two requests in flight", async () => {
    const h = harness();
    const names = ["a", "b", "c", "d", "e", "f", "g"];
    const steps: WarmupStep[] = names.map((name) => ({ name, store: h.store(name) }));

    const run = runWarmup(steps);
    expect(h.pending()).toEqual(["a", "b"]);

    await h.answer("a");
    expect(h.pending()).toEqual(["b", "c"]);
    await h.answer("c");
    expect(h.pending()).toEqual(["b", "d"]);

    await h.drain();
    await run.done;

    expect(h.calls).toEqual(names);
    expect(h.maxInFlight()).toBe(WARMUP_CONCURRENCY);
    expect(WARMUP_CONCURRENCY).toBe(2);
    for (const s of steps) expect(s.store.getState().loaded).toBe(true);
  });

  it("skips stores that are already loaded or in flight", async () => {
    const h = harness();
    const loaded = h.store("loaded");
    const inFlight = h.store("in-flight");
    const cold = h.store("cold");
    // A page got there first: one list is in memory, one is on its way.
    void loaded.getState().ensureLoaded();
    await h.answer("loaded");
    void inFlight.getState().ensureLoaded();
    expect(h.calls).toEqual(["loaded", "in-flight"]);

    const run = runWarmup([
      { name: "loaded", store: loaded },
      { name: "in-flight", store: inFlight },
      { name: "cold", store: cold },
    ]);
    await h.drain();
    await run.done;

    // One request each: the warm-up added only the cold one.
    expect(h.calls).toEqual(["loaded", "in-flight", "cold"]);
  });

  it("starts only once the page's own requests have answered", async () => {
    const h = harness();
    const page1 = h.store("page-1");
    const page2 = h.store("page-2");
    const rest1 = h.store("rest-1");
    const rest2 = h.store("rest-2");
    const rest3 = h.store("rest-3");
    // The page mounted and asked for its two lists before the warm-up runs.
    void page1.getState().ensureLoaded();
    void page2.getState().ensureLoaded();

    const run = runWarmup([
      { name: "page-1", store: page1 },
      { name: "rest-1", store: rest1 },
      { name: "page-2", store: page2 },
      { name: "rest-2", store: rest2 },
      { name: "rest-3", store: rest3 },
    ]);
    expect(h.pending()).toEqual(["page-1", "page-2"]);
    // One of the page's requests is still out: a place under the cap is
    // free, but the warm-up has not begun.
    await h.answer("page-1");
    expect(h.pending()).toEqual(["page-2"]);

    await h.answer("page-2");
    expect(h.pending()).toEqual(["rest-1", "rest-2"]);

    await h.drain();
    await run.done;
    expect(h.calls).toEqual(["page-1", "page-2", "rest-1", "rest-2", "rest-3"]);
    expect(h.maxInFlight()).toBe(2);
  });

  it("once under way, counts a later page's requests against the cap", async () => {
    const h = harness();
    const later1 = h.store("later-1");
    const later2 = h.store("later-2");
    const steps: WarmupStep[] = [
      { name: "a", store: h.store("a") },
      { name: "b", store: h.store("b") },
      { name: "later-1", store: later1 },
      { name: "later-2", store: later2 },
      { name: "c", store: h.store("c") },
      { name: "d", store: h.store("d") },
    ];

    const run = runWarmup(steps);
    expect(h.pending()).toEqual(["a", "b"]);
    // The user navigates: the new page asks for its two lists at once.
    void later1.getState().ensureLoaded();
    void later2.getState().ensureLoaded();

    // The warm-up's own requests land; the page's two fill the cap.
    await h.answer("a");
    await h.answer("b");
    expect(h.pending()).toEqual(["later-1", "later-2"]);

    await h.answer("later-1");
    expect(h.pending()).toEqual(["later-2", "c"]);

    await h.drain();
    await run.done;
    expect(h.calls).toEqual(["a", "b", "later-1", "later-2", "c", "d"]);
  });

  it("survives a store that fails: the others still load and the run finishes", async () => {
    const h = harness();
    const a = h.store("a");
    const broken = h.store("broken");
    const c = h.store("c");
    const d = h.store("d");

    const run = runWarmup([
      { name: "a", store: a },
      { name: "broken", store: broken },
      { name: "c", store: c },
      { name: "d", store: d },
    ]);
    await h.fail("broken");
    expect(h.pending()).toEqual(["a", "c"]);
    await h.drain();
    await run.done;

    expect(broken.getState().loaded).toBe(false);
    expect(broken.getState().error).toBe("broken down");
    for (const s of [a, c, d]) expect(s.getState().loaded).toBe(true);
    // Not retried in the background; its page asks again when it mounts.
    expect(h.calls).toEqual(["a", "broken", "c", "d"]);
    expect(h.maxInFlight()).toBe(2);
  });

  it("loads a store after its dependencies, one request per step", async () => {
    const h = harness();
    const leaf = h.store("leaf");
    const middle = h.store("middle", [leaf]);
    const other = h.store("other");
    const top = h.store("top", [middle, other]);

    const run = runWarmup([
      { name: "leaf", store: leaf },
      { name: "middle", store: middle, needs: [leaf] },
      { name: "other", store: other },
      { name: "top", store: top, needs: [middle, other] },
    ]);
    // `middle` joins the `leaf` request that is already in flight.
    expect(h.pending()).toEqual(["leaf", "middle"]);
    await h.answer("leaf");
    expect(h.pending()).toEqual(["middle", "other"]);
    await h.answer("middle");
    expect(h.pending()).toEqual(["other", "top"]);
    await h.drain();
    await run.done;

    expect(h.calls).toEqual(["leaf", "middle", "other", "top"]);
    expect(h.maxInFlight()).toBe(2);
  });

  it("skips a store whose dependency failed, instead of retrying it on top of the cap", async () => {
    const h = harness();
    const leaf = h.store("leaf");
    const dependent = h.store("dependent", [leaf]);
    const a = h.store("a");
    const b = h.store("b");

    const run = runWarmup([
      { name: "leaf", store: leaf },
      { name: "a", store: a },
      { name: "dependent", store: dependent, needs: [leaf] },
      { name: "b", store: b },
    ]);
    await h.fail("leaf");
    await h.drain();
    await run.done;

    expect(h.calls).toEqual(["leaf", "a", "b"]);
    expect(dependent.getState().loaded).toBe(false);
    expect(h.maxInFlight()).toBe(2);
  });

  it("cancel() starts nothing further", async () => {
    const h = harness();
    const steps: WarmupStep[] = ["a", "b", "c", "d"].map((name) => ({
      name,
      store: h.store(name),
    }));

    const run = runWarmup(steps);
    expect(h.pending()).toEqual(["a", "b"]);
    run.cancel();
    await run.done;

    // What was in flight lands; nothing takes its place.
    await h.drain();
    expect(h.calls).toEqual(["a", "b"]);
    expect(steps[2].store.getState().loading).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The real thirteen stores, over a `fetch` the test answers.

const LIST_BODIES: Record<string, unknown> = {
  "/agents": { agents: [] },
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

interface OpenRequest {
  path: string;
  orgId: string | null;
  answer: () => void;
}

function stubFetch() {
  const requests: OpenRequest[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL) => {
      const url = new URL(String(input));
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return new Promise<Response>((resolve) => {
        requests.push({
          path: url.pathname,
          orgId: url.searchParams.get("org_id"),
          answer: () => {
            inFlight -= 1;
            resolve(
              new Response(JSON.stringify(LIST_BODIES[url.pathname] ?? {}), {
                status: 200,
                headers: { "Content-Type": "application/json" },
              })
            );
          },
        });
      });
    })
  );
  return {
    requests,
    paths: () => requests.map((r) => r.path),
    maxInFlight: () => maxInFlight,
    inFlight: () => inFlight,
    /** Answers every request issued so far, then lets the stores react. */
    async answerAll(from = 0) {
      for (const r of requests.slice(from)) r.answer();
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}

describe("scheduleBackgroundWarmup", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetAllStores();
    useAuthStore.setState({ accessToken: "token", user: null, bootstrapped: true });
    useOrgStore.setState({ organizations: [], activeOrgId: "o1" });
  });

  afterEach(() => {
    resetAllStores();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("lists every createListStore the dashboard prefetched, each after its dependencies", () => {
    expect(WARMUP_STEPS.map((s) => s.name)).toEqual([
      "parameter-definitions",
      "tools",
      "models",
      "agents",
      "stages",
      "default-tools",
      "mcp-connections",
      "integrations",
      "json-documents",
      "filesystems",
      "api-keys",
      "sres",
      "data-windows",
    ]);
    WARMUP_STEPS.forEach((step, i) => {
      const earlier = WARMUP_STEPS.slice(0, i).map((s) => s.store);
      for (const dependency of step.needs ?? []) expect(earlier).toContain(dependency);
    });
  });

  it("waits for an idle moment, then loads all thirteen lists two at a time", async () => {
    const api = stubFetch();

    scheduleBackgroundWarmup();
    await vi.advanceTimersByTimeAsync(WARMUP_FALLBACK_DELAY_MS - 1);
    expect(api.requests).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1);
    expect(api.paths()).toEqual(["/parameter-definitions", "/tools"]);

    // Answer one request at a time: each answer lets exactly one more out.
    for (let i = 0; i < api.requests.length; i++) {
      api.requests[i].answer();
      await vi.advanceTimersByTimeAsync(0);
      expect(api.inFlight()).toBeLessThanOrEqual(2);
    }

    expect(api.paths()).toEqual([
      "/parameter-definitions",
      "/tools",
      "/models",
      "/agents",
      "/stages",
      "/default-tools",
      "/mcp-connections",
      "/integrations",
      "/json-documents",
      "/filesystems",
      "/api-keys",
      "/sres",
      "/data-windows",
    ]);
    expect(api.maxInFlight()).toBe(2);
    for (const step of WARMUP_STEPS) expect(step.store.getState().loaded).toBe(true);
  });

  it("uses requestIdleCallback where the browser has it, with a timeout", async () => {
    const api = stubFetch();
    let idle: (() => void) | null = null;
    const requestIdleCallback = vi.fn((cb: () => void) => {
      idle = cb;
      return 7;
    });
    const cancelIdleCallback = vi.fn();
    vi.stubGlobal("requestIdleCallback", requestIdleCallback);
    vi.stubGlobal("cancelIdleCallback", cancelIdleCallback);

    const cancel = scheduleBackgroundWarmup();
    expect(requestIdleCallback).toHaveBeenCalledWith(expect.any(Function), {
      timeout: WARMUP_IDLE_TIMEOUT_MS,
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(api.requests).toHaveLength(0);

    idle!();
    expect(api.paths()).toEqual(["/parameter-definitions", "/tools"]);

    cancel();
    expect(cancelIdleCallback).toHaveBeenCalledWith(7);
  });

  it("an org switch during the warm-up ends it: no request for the old org afterwards", async () => {
    const api = stubFetch();
    scheduleBackgroundWarmup();
    await vi.advanceTimersByTimeAsync(WARMUP_FALLBACK_DELAY_MS);
    expect(api.paths()).toEqual(["/parameter-definitions", "/tools"]);

    // `setActiveOrg` resets every store, which cancels the run first.
    useOrgStore.getState().setActiveOrg("o2");
    await api.answerAll();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(api.paths()).toEqual(["/parameter-definitions", "/tools"]);
    expect(api.requests.every((r) => r.orgId === "o1")).toBe(true);
    for (const step of WARMUP_STEPS) {
      expect(step.store.getState()).toMatchObject({ loaded: false, loading: false });
    }

    // The next warm-up (scheduled by the layout for the new org) starts over.
    scheduleBackgroundWarmup();
    await vi.advanceTimersByTimeAsync(WARMUP_FALLBACK_DELAY_MS);
    expect(api.requests.slice(2).map((r) => [r.path, r.orgId])).toEqual([
      ["/parameter-definitions", "o2"],
      ["/tools", "o2"],
    ]);
  });

  it("an org switch before the idle moment means the warm-up never starts", async () => {
    const api = stubFetch();
    scheduleBackgroundWarmup();
    useOrgStore.getState().setActiveOrg("o2");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(api.requests).toHaveLength(0);
  });

  it("a logout during the warm-up ends it", async () => {
    const api = stubFetch();
    scheduleBackgroundWarmup();
    await vi.advanceTimersByTimeAsync(WARMUP_FALLBACK_DELAY_MS);
    expect(api.requests).toHaveLength(2);

    useAuthStore.getState().logout();
    await api.answerAll();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(api.requests).toHaveLength(2);
  });

  it("scheduling again replaces the warm-up that was waiting", async () => {
    const api = stubFetch();
    scheduleBackgroundWarmup();
    await vi.advanceTimersByTimeAsync(WARMUP_FALLBACK_DELAY_MS - 1);
    scheduleBackgroundWarmup();
    await vi.advanceTimersByTimeAsync(1);
    // The first one's moment has come and gone without a request.
    expect(api.requests).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(WARMUP_FALLBACK_DELAY_MS);
    expect(api.paths()).toEqual(["/parameter-definitions", "/tools"]);
  });

  it("the returned function cancels it", async () => {
    const api = stubFetch();
    const cancel = scheduleBackgroundWarmup();
    await vi.advanceTimersByTimeAsync(WARMUP_FALLBACK_DELAY_MS);
    expect(api.requests).toHaveLength(2);

    cancel();
    await api.answerAll();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(api.requests).toHaveLength(2);
  });
});
