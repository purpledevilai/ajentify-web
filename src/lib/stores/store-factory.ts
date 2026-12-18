import { create, type StateCreator, type StoreApi, type UseBoundStore } from "zustand";
import { registerStore } from "./registry";

export interface ListStoreState<T, K extends keyof T> {
  data: T[];
  loaded: boolean;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  ensureLoaded: () => Promise<T[]>;
  refresh: () => Promise<T[]>;
  reset: () => void;
  getById: (id: T[K]) => Promise<T | undefined>;
  upsert: (item: T) => void;
  removeById: (id: T[K]) => void;
}

export interface ListStoreOptions<T, K extends keyof T> {
  name: string;
  fetcher: () => Promise<T[]>;
  idKey: K;
  /**
   * Stores this one is rendered together with (an agent row names its tools,
   * a tool row shows its parameters). No fetcher needs a dependency's data,
   * so they are loaded alongside this store's own list, not before it:
   *
   * - `refresh()` calls the fetcher first and, in the same tick, asks every
   *   dependency to `ensureLoaded()`. The requests travel together.
   * - The state follows this store's own request only: `data` and `loaded`
   *   are set the moment its own list arrives, and `error` is only ever its
   *   own fetcher's error. A page that renders this list does not wait for
   *   the dependencies.
   * - The promise returned by `ensureLoaded()`, `refresh()` and `getById()`
   *   resolves once this list AND every dependency is loaded. Code that
   *   awaits it can read the dependencies straight after.
   *
   * When a dependency fails and this store's own fetch succeeds: the list is
   * kept and shown (`loaded: true`, `error: null`), the failure is recorded
   * on the dependency's own store, and the returned promise rejects with the
   * dependency's error, so an awaiting caller never continues on a missing
   * dependency. The next `ensureLoaded()` / `getById()` asks the dependency
   * again (its own `ensureLoaded()` retries a failed load) without fetching
   * this list a second time, and keeps doing so until the dependency loads.
   * When both fail, the promise rejects with this store's own error.
   */
  dependencies?: Array<{ ensureLoaded: () => Promise<unknown> }>;
}

export function createListStore<T, K extends keyof T>(
  opts: ListStoreOptions<T, K>
): UseBoundStore<StoreApi<ListStoreState<T, K>>> {
  // Single-flight slot lives in the factory closure so concurrent
  // ensureLoaded() callers coalesce onto one fetcher invocation.
  let inflight: Promise<T[]> | null = null;
  // Generation token bumped by `refresh()` and `reset()`. Each in-flight
  // fetch captures the gen at start time; if a newer call (or a reset)
  // bumps it before this fetch resolves, the stale result is discarded
  // instead of clobbering the store.
  let generation = 0;

  const hasDependencies = !!opts.dependencies?.length;
  // True from the start of a load until the dependencies requested with it
  // have loaded: while it is, a list that is already in memory does not yet
  // stand for "and its dependencies". Stays true when they fail, so the next
  // caller asks them again. Cleared by `reset()`.
  let dependenciesOwed = false;
  // Each dependency coalesces and caches on its own, so asking again joins
  // the request while it is in flight and retries it after a failure.
  const loadDependencies = async (gen: number): Promise<void> => {
    await Promise.all((opts.dependencies ?? []).map((d) => d.ensureLoaded()));
    // Not for a load that a newer refresh() or a reset() has replaced.
    if (gen === generation) dependenciesOwed = false;
  };

  const creator: StateCreator<ListStoreState<T, K>> = (set, get) => ({
    data: [],
    loaded: false,
    loading: false,
    refreshing: false,
    error: null,

    async ensureLoaded() {
      const s = get();
      if (s.loaded) {
        if (!dependenciesOwed) return s.data;
        // This list is in memory, its dependencies are not yet: they are
        // still in flight, or they failed and are asked again here.
        await loadDependencies(generation);
        return get().data;
      }
      if (inflight) return inflight;
      return get().refresh();
    },

    async refresh() {
      const myGen = ++generation;
      const isFirst = !get().loaded;
      dependenciesOwed = hasDependencies;
      set({ loading: isFirst, refreshing: !isFirst, error: null });
      // This store's own request. It alone writes the state.
      const fetchOwn = async (): Promise<T[]> => {
        try {
          const data = await opts.fetcher();
          if (myGen === generation) {
            set({
              data,
              loaded: true,
              loading: false,
              refreshing: false,
              error: null,
            });
          }
          return data;
        } catch (e) {
          if (myGen === generation) {
            const msg = e instanceof Error ? e.message : "Unknown error";
            set({ loading: false, refreshing: false, error: msg });
          }
          throw e;
        }
      };
      const run = async (): Promise<T[]> => {
        try {
          if (!hasDependencies) return await fetchOwn();
          // Own request first, dependencies in the same tick. `allSettled`
          // so neither is left as an unhandled rejection while the other is
          // still on its way.
          const [own, deps] = await Promise.allSettled([
            fetchOwn(),
            loadDependencies(myGen),
          ]);
          if (own.status === "rejected") throw own.reason;
          if (deps.status === "rejected") throw deps.reason;
          return own.value;
        } finally {
          // Only clear the slot if it's still ours — a newer refresh() or
          // reset() may have replaced it while we were awaiting.
          if (inflight === p) inflight = null;
        }
      };
      const p = run();
      inflight = p;
      return p;
    },

    reset() {
      // Bumping generation neutralises any in-flight fetch so its eventual
      // resolve/reject can't write to the store after we've cleared it.
      generation++;
      inflight = null;
      dependenciesOwed = false;
      set({
        data: [],
        loaded: false,
        loading: false,
        refreshing: false,
        error: null,
      });
    },

    async getById(id) {
      const s = get();
      // Also when the list is in memory but its dependencies are not yet:
      // the row is handed out once they are loaded too.
      if (!s.loaded || dependenciesOwed) await get().ensureLoaded();
      return get().data.find((item) => item[opts.idKey] === id);
    },

    upsert(item) {
      const current = get().data;
      const idx = current.findIndex((d) => d[opts.idKey] === item[opts.idKey]);
      const next = [...current];
      if (idx >= 0) next[idx] = item;
      else next.push(item);
      set({ data: next });
    },

    removeById(id) {
      set({ data: get().data.filter((d) => d[opts.idKey] !== id) });
    },
  });

  const store = create<ListStoreState<T, K>>(creator);
  registerStore({ reset: () => store.getState().reset() });
  return store;
}
