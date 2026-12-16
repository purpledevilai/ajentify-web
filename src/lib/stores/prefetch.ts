import { useAgentsStore } from "./agents-store";
import { useToolsStore } from "./tools-store";
import { useDefaultToolsStore } from "./default-tools-store";
import { useModelsStore } from "./models-store";
import { usePdStore } from "./parameter-definitions-store";
import { useApiKeysStore } from "./api-keys-store";
import { useDataWindowsStore } from "./data-windows-store";
import { useIntegrationsStore } from "./integrations-store";
import { useJsonDocumentsStore } from "./json-documents-store";
import { useFilesystemsStore } from "./filesystems-store";
import { useStagesStore } from "./stages-store";
import { useSresStore } from "./sres-store";
import { useMcpConnectionsStore } from "./mcp-connections-store";
import { onBeforeResetAllStores } from "./registry";

/**
 * Background warm-up of the list stores.
 *
 * A page asks for the lists it renders itself, the moment it mounts. The
 * warm-up loads every other list afterwards, a few at a time, so that later
 * navigation finds its list in memory. It replaces an eager prefetch that
 * requested all thirteen lists at once on every hard load: against an API
 * whose every extra simultaneous request can be a cold start, the size of
 * that first burst was the cost.
 */

/** The part of a list store the warm-up reads. Every `createListStore` store fits. */
export interface WarmupStore {
  getState: () => {
    loaded: boolean;
    /** Must be true synchronously after `ensureLoaded()` starts a first load. */
    loading: boolean;
    refreshing: boolean;
    ensureLoaded: () => Promise<unknown>;
  };
  subscribe: (listener: () => void) => () => void;
}

export interface WarmupStep {
  name: string;
  store: WarmupStore;
  /** The stores `store` declares as its `dependencies`. */
  needs?: WarmupStore[];
}

/** List requests allowed in flight while the warm-up adds another. */
export const WARMUP_CONCURRENCY = 2;
/** Longest wait for the browser to report an idle moment before starting anyway. */
export const WARMUP_IDLE_TIMEOUT_MS = 2000;
/** The wait where `requestIdleCallback` does not exist (Safari). */
export const WARMUP_FALLBACK_DELAY_MS = 300;

/**
 * Every list the dashboard keeps in memory, in the order the warm-up loads
 * them. Two rules decide the order:
 *
 * 1. A store comes after the stores it depends on. Its `ensureLoaded()` also
 *    asks for its dependencies; listed after them it finds them loaded or in
 *    flight, so each step issues exactly one request and the cap holds.
 * 2. Otherwise, what most pages read comes first: agents (with the tools and
 *    models its rows name), then stages, down to data windows, which no page
 *    reads.
 */
export const WARMUP_STEPS: WarmupStep[] = [
  { name: "parameter-definitions", store: usePdStore },
  { name: "tools", store: useToolsStore, needs: [usePdStore] },
  { name: "models", store: useModelsStore },
  { name: "agents", store: useAgentsStore, needs: [useToolsStore, useModelsStore] },
  { name: "stages", store: useStagesStore },
  { name: "default-tools", store: useDefaultToolsStore },
  { name: "mcp-connections", store: useMcpConnectionsStore },
  { name: "integrations", store: useIntegrationsStore },
  { name: "json-documents", store: useJsonDocumentsStore },
  { name: "filesystems", store: useFilesystemsStore },
  { name: "api-keys", store: useApiKeysStore },
  { name: "sres", store: useSresStore, needs: [usePdStore] },
  { name: "data-windows", store: useDataWindowsStore },
];

export interface WarmupRun {
  /** Resolves when every load this run started has settled, or on `cancel()`. */
  done: Promise<void>;
  /** Start nothing further. Requests already in flight finish on their own. */
  cancel: () => void;
}

const isInFlight = (store: WarmupStore) => {
  const s = store.getState();
  return s.loading || s.refreshing;
};

/** Loaded, or on its way: asking for it again issues no request. */
const isAskedFor = (store: WarmupStore) => {
  const s = store.getState();
  return s.loaded || s.loading;
};

/**
 * Walk `steps` in order and load each store that is not in memory yet.
 *
 * - It starts once no list request is in flight: whatever the page asked
 *   for when it mounted has answered, so the warm-up never runs alongside
 *   the page's first content.
 * - From then on the cap counts list requests in flight across all the
 *   steps' stores, whoever started them. So the warm-up never has more than
 *   `concurrency` of its own requests in flight, and it adds none while a
 *   page that mounted later has that many of its own in flight.
 * - Only the steps' stores are watched. A request a page makes outside them
 *   (an organization's detail, an agent's schedules) is not counted.
 * - A store that is already loaded or in flight is skipped.
 * - A failed load ends that step only; the next store is started as usual
 *   and the failure stays on the failed store for its page to show.
 * - A store whose dependency failed earlier in the run is skipped: loading
 *   it would retry the dependency as a second request on top of the cap.
 *   The page that reads it asks again when it mounts.
 */
export function runWarmup(
  steps: WarmupStep[] = WARMUP_STEPS,
  concurrency: number = WARMUP_CONCURRENCY
): WarmupRun {
  let next = 0;
  let cancelled = false;
  let pumping = false;
  const started: Promise<unknown>[] = [];
  let unsubscribes: Array<() => void> = [];
  let finish: () => void = () => {};
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });

  const stopListening = () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
    unsubscribes = [];
  };

  const pump = () => {
    // Starting a load changes a store, which calls back into here.
    if (cancelled || pumping) return;
    pumping = true;
    try {
      while (
        next < steps.length &&
        // The first request waits for a clear field, the rest for a free place.
        steps.filter((s) => isInFlight(s.store)).length <
          (started.length === 0 ? 1 : concurrency)
      ) {
        const step = steps[next++];
        if (isAskedFor(step.store)) continue;
        if (step.needs?.some((dependency) => !isAskedFor(dependency))) continue;
        started.push(
          step.store
            .getState()
            .ensureLoaded()
            .catch(() => {})
        );
      }
    } finally {
      pumping = false;
    }
    if (next >= steps.length) {
      stopListening();
      void Promise.all(started).then(finish);
    }
  };

  // A request landing (or failing) frees a place: look again.
  unsubscribes = steps.map((s) => s.store.subscribe(pump));
  pump();

  return {
    done,
    cancel: () => {
      if (cancelled) return;
      cancelled = true;
      stopListening();
      finish();
    },
  };
}

/** Run `fn` at the browser's next idle moment. Returns a cancel function. */
function whenIdle(fn: () => void): () => void {
  if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(() => fn(), {
      timeout: WARMUP_IDLE_TIMEOUT_MS,
    });
    return () => window.cancelIdleCallback(id);
  }
  const id = setTimeout(fn, WARMUP_FALLBACK_DELAY_MS);
  return () => clearTimeout(id);
}

let cancelCurrent: (() => void) | null = null;

/**
 * Warm the list stores in the background: wait for an idle moment, then
 * `runWarmup()`. One warm-up exists at a time; scheduling again replaces it.
 * Returns a cancel function (also safe to call after it has finished).
 *
 * `resetAllStores()` cancels it before clearing anything, so an org switch or
 * a logout ends the run for the previous organization on the spot.
 */
export function scheduleBackgroundWarmup(): () => void {
  cancelCurrent?.();
  let run: WarmupRun | null = null;
  const cancelIdle = whenIdle(() => {
    run = runWarmup();
  });
  const cancel = () => {
    cancelIdle();
    run?.cancel();
    if (cancelCurrent === cancel) cancelCurrent = null;
  };
  cancelCurrent = cancel;
  return cancel;
}

onBeforeResetAllStores(() => cancelCurrent?.());
