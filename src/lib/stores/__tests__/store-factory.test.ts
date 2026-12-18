import { describe, it, expect, vi } from "vitest";
import { createListStore } from "../store-factory";

interface Foo {
  id: string;
  n: number;
}

describe("createListStore", () => {
  it("coalesces concurrent ensureLoaded calls onto one fetcher invocation", async () => {
    const fetcher = vi.fn(async (): Promise<Foo[]> => {
      await new Promise((r) => setTimeout(r, 10));
      return [{ id: "a", n: 1 }];
    });
    const useFoo = createListStore<Foo, "id">({
      name: "foo",
      fetcher,
      idKey: "id",
    });
    await Promise.all([
      useFoo.getState().ensureLoaded(),
      useFoo.getState().ensureLoaded(),
      useFoo.getState().ensureLoaded(),
    ]);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(useFoo.getState().loaded).toBe(true);
    expect(useFoo.getState().data).toEqual([{ id: "a", n: 1 }]);
  });

  it("does not refetch when already loaded", async () => {
    const fetcher = vi.fn(async () => [{ id: "a", n: 1 }] as Foo[]);
    const useFoo = createListStore<Foo, "id">({
      name: "foo",
      fetcher,
      idKey: "id",
    });
    await useFoo.getState().ensureLoaded();
    await useFoo.getState().ensureLoaded();
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("refresh always re-runs the fetcher", async () => {
    const fetcher = vi.fn(async () => [{ id: "a", n: 1 }] as Foo[]);
    const useFoo = createListStore<Foo, "id">({
      name: "foo",
      fetcher,
      idKey: "id",
    });
    await useFoo.getState().ensureLoaded();
    await useFoo.getState().refresh();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("reset clears state and inflight", async () => {
    const useFoo = createListStore<Foo, "id">({
      name: "foo",
      fetcher: async () => [{ id: "a", n: 1 }],
      idKey: "id",
    });
    await useFoo.getState().ensureLoaded();
    useFoo.getState().reset();
    expect(useFoo.getState().loaded).toBe(false);
    expect(useFoo.getState().data).toEqual([]);
  });

  it("upsert adds new items and replaces existing", () => {
    const useFoo = createListStore<Foo, "id">({
      name: "foo",
      fetcher: async () => [],
      idKey: "id",
    });
    useFoo.getState().upsert({ id: "a", n: 1 });
    useFoo.getState().upsert({ id: "b", n: 2 });
    expect(useFoo.getState().data).toEqual([
      { id: "a", n: 1 },
      { id: "b", n: 2 },
    ]);
    useFoo.getState().upsert({ id: "a", n: 99 });
    expect(useFoo.getState().data).toEqual([
      { id: "a", n: 99 },
      { id: "b", n: 2 },
    ]);
  });

  it("removeById removes items", () => {
    const useFoo = createListStore<Foo, "id">({
      name: "foo",
      fetcher: async () => [],
      idKey: "id",
    });
    useFoo.getState().upsert({ id: "a", n: 1 });
    useFoo.getState().upsert({ id: "b", n: 2 });
    useFoo.getState().removeById("a");
    expect(useFoo.getState().data).toEqual([{ id: "b", n: 2 }]);
  });

  it("getById ensures loaded before searching", async () => {
    const fetcher = vi.fn(async () => [
      { id: "a", n: 1 },
      { id: "b", n: 2 },
    ] as Foo[]);
    const useFoo = createListStore<Foo, "id">({
      name: "foo",
      fetcher,
      idKey: "id",
    });
    const item = await useFoo.getState().getById("b");
    expect(fetcher).toHaveBeenCalledOnce();
    expect(item).toEqual({ id: "b", n: 2 });
  });

  it("records error and rethrows on fetcher failure", async () => {
    const useFoo = createListStore<Foo, "id">({
      name: "foo",
      fetcher: async () => {
        throw new Error("boom");
      },
      idKey: "id",
    });
    await expect(useFoo.getState().ensureLoaded()).rejects.toThrow("boom");
    expect(useFoo.getState().error).toBe("boom");
    expect(useFoo.getState().loaded).toBe(false);
    expect(useFoo.getState().loading).toBe(false);
  });

  it("reset during in-flight load discards the late fetcher result", async () => {
    let resolveFetcher: (v: Foo[]) => void = () => {};
    const fetcher = vi.fn(
      () =>
        new Promise<Foo[]>((res) => {
          resolveFetcher = res;
        })
    );
    const useFoo = createListStore<Foo, "id">({
      name: "foo",
      fetcher,
      idKey: "id",
    });

    const pending = useFoo.getState().ensureLoaded();
    expect(useFoo.getState().loading).toBe(true);

    useFoo.getState().reset();
    expect(useFoo.getState().loaded).toBe(false);
    expect(useFoo.getState().data).toEqual([]);

    // Resolve the stale fetcher AFTER reset — it must NOT repopulate the store.
    resolveFetcher([{ id: "a", n: 1 }]);
    await pending.catch(() => {});

    expect(useFoo.getState().loaded).toBe(false);
    expect(useFoo.getState().data).toEqual([]);
    expect(useFoo.getState().loading).toBe(false);
  });

  it("a newer refresh supersedes an in-flight older refresh", async () => {
    const resolvers: Array<(v: Foo[]) => void> = [];
    const fetcher = vi.fn(
      () =>
        new Promise<Foo[]>((res) => {
          resolvers.push(res);
        })
    );
    const useFoo = createListStore<Foo, "id">({
      name: "foo",
      fetcher,
      idKey: "id",
    });

    const first = useFoo.getState().refresh();
    const second = useFoo.getState().refresh();

    // Resolve the SECOND call first, then the (stale) first call.
    resolvers[1]!([{ id: "new", n: 2 }]);
    resolvers[0]!([{ id: "stale", n: 1 }]);

    await Promise.all([first.catch(() => {}), second]);

    // The store must reflect the newer call's result, not the stale one.
    expect(useFoo.getState().data).toEqual([{ id: "new", n: 2 }]);
    expect(useFoo.getState().loaded).toBe(true);
  });
});

/** A promise and the functions that settle it, for holding a fetcher open. */
function deferred<V>() {
  let resolve: (v: V) => void = () => {};
  let reject: (e: unknown) => void = () => {};
  const promise = new Promise<V>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets every already-settled promise run its continuations. */
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe("createListStore dependencies", () => {
  /** A child store with one dependency, each fetcher held open by the test. */
  function pair() {
    const depFetch = deferred<Foo[]>();
    const childFetch = deferred<Foo[]>();
    const depFetcher = vi.fn(() => depFetch.promise);
    const childFetcher = vi.fn(() => childFetch.promise);
    const dep = createListStore<Foo, "id">({
      name: "dep",
      fetcher: depFetcher,
      idKey: "id",
    });
    const child = createListStore<Foo, "id">({
      name: "child",
      fetcher: childFetcher,
      idKey: "id",
      dependencies: [{ ensureLoaded: () => dep.getState().ensureLoaded() }],
    });
    return { dep, child, depFetch, childFetch, depFetcher, childFetcher };
  }

  it("starts its own fetch together with its dependencies, not after them", () => {
    const { dep, child, depFetcher, childFetcher } = pair();

    void child.getState().ensureLoaded();

    // Both requests are out in the same tick, the store's own one first,
    // while the dependency has not answered.
    expect(childFetcher).toHaveBeenCalledOnce();
    expect(depFetcher).toHaveBeenCalledOnce();
    expect(childFetcher.mock.invocationCallOrder[0]).toBeLessThan(
      depFetcher.mock.invocationCallOrder[0]
    );
    expect(dep.getState().loaded).toBe(false);
    expect(dep.getState().loading).toBe(true);
    expect(child.getState().loading).toBe(true);
  });

  it("is loaded as soon as its own data arrives, while a dependency is still in flight", async () => {
    const { dep, child, childFetch } = pair();

    void child.getState().ensureLoaded();
    childFetch.resolve([{ id: "a", n: 1 }]);
    await flush();

    expect(child.getState().loaded).toBe(true);
    expect(child.getState().loading).toBe(false);
    expect(child.getState().data).toEqual([{ id: "a", n: 1 }]);
    expect(dep.getState().loaded).toBe(false);
  });

  it("resolves ensureLoaded() only once the dependencies are loaded too", async () => {
    const { dep, child, depFetch, childFetch } = pair();
    const settled = vi.fn();

    const pending = child.getState().ensureLoaded().then(settled);
    childFetch.resolve([{ id: "a", n: 1 }]);
    await flush();
    expect(child.getState().loaded).toBe(true);
    expect(settled).not.toHaveBeenCalled();

    depFetch.resolve([{ id: "d", n: 9 }]);
    await pending;
    expect(settled).toHaveBeenCalledWith([{ id: "a", n: 1 }]);
    expect(dep.getState().loaded).toBe(true);
  });

  it("makes a later ensureLoaded() and getById() wait for a dependency that is still in flight", async () => {
    const { dep, child, depFetch, childFetch, childFetcher } = pair();
    void child.getState().ensureLoaded();
    childFetch.resolve([{ id: "a", n: 1 }]);
    await flush();
    expect(child.getState().loaded).toBe(true);

    // The list is in memory, yet both promises stand for "and its dependencies".
    const again = vi.fn();
    const byId = vi.fn();
    const p1 = child.getState().ensureLoaded().then(again);
    const p2 = child.getState().getById("a").then(byId);
    await flush();
    expect(again).not.toHaveBeenCalled();
    expect(byId).not.toHaveBeenCalled();

    depFetch.resolve([]);
    await Promise.all([p1, p2]);
    expect(again).toHaveBeenCalledWith([{ id: "a", n: 1 }]);
    expect(byId).toHaveBeenCalledWith({ id: "a", n: 1 });
    expect(dep.getState().loaded).toBe(true);
    // None of this fetched the list again.
    expect(childFetcher).toHaveBeenCalledOnce();
  });

  it("refresh() waits for the dependencies as well", async () => {
    const { child, depFetch, childFetch } = pair();
    const settled = vi.fn();

    const pending = child.getState().refresh().then(settled);
    childFetch.resolve([]);
    await flush();
    expect(settled).not.toHaveBeenCalled();

    depFetch.resolve([]);
    await pending;
    expect(settled).toHaveBeenCalled();
  });

  it("coalesces callers while both requests are in flight", async () => {
    const { child, depFetch, childFetch, depFetcher, childFetcher } = pair();

    const all = Promise.all([
      child.getState().ensureLoaded(),
      child.getState().ensureLoaded(),
      child.getState().getById("a"),
    ]);
    childFetch.resolve([{ id: "a", n: 1 }]);
    depFetch.resolve([]);
    await all;

    expect(childFetcher).toHaveBeenCalledOnce();
    expect(depFetcher).toHaveBeenCalledOnce();
  });

  it("returns at once, without touching dependencies, when a loaded list owes none", async () => {
    const { child, depFetch, childFetch, depFetcher } = pair();
    const first = child.getState().ensureLoaded();
    childFetch.resolve([{ id: "a", n: 1 }]);
    depFetch.resolve([]);
    await first;
    depFetcher.mockClear();

    await expect(child.getState().ensureLoaded()).resolves.toEqual([{ id: "a", n: 1 }]);
    await expect(child.getState().getById("a")).resolves.toEqual({ id: "a", n: 1 });
    expect(depFetcher).not.toHaveBeenCalled();
  });

  describe("when a dependency fails and the store's own fetch succeeds", () => {
    it("keeps and shows the list, records the failure on the dependency, and rejects the promise", async () => {
      const { dep, child, depFetch, childFetch } = pair();

      const pending = child.getState().ensureLoaded();
      childFetch.resolve([{ id: "a", n: 1 }]);
      depFetch.reject(new Error("dep down"));

      await expect(pending).rejects.toThrow("dep down");
      // The list is usable: a page that renders it shows it.
      expect(child.getState().loaded).toBe(true);
      expect(child.getState().data).toEqual([{ id: "a", n: 1 }]);
      expect(child.getState().loading).toBe(false);
      expect(child.getState().error).toBeNull();
      // The failure is the dependency's.
      expect(dep.getState().loaded).toBe(false);
      expect(dep.getState().error).toBe("dep down");
    });

    it("asks the dependency again on the next ensureLoaded(), without refetching the list", async () => {
      const depFetcher = vi
        .fn<() => Promise<Foo[]>>()
        .mockRejectedValueOnce(new Error("dep down"))
        .mockResolvedValue([{ id: "d", n: 9 }]);
      const childFetcher = vi.fn(async (): Promise<Foo[]> => [{ id: "a", n: 1 }]);
      const dep = createListStore<Foo, "id">({ name: "dep", fetcher: depFetcher, idKey: "id" });
      const child = createListStore<Foo, "id">({
        name: "child",
        fetcher: childFetcher,
        idKey: "id",
        dependencies: [{ ensureLoaded: () => dep.getState().ensureLoaded() }],
      });

      await expect(child.getState().ensureLoaded()).rejects.toThrow("dep down");
      expect(child.getState().loaded).toBe(true);

      // An awaiting caller never continues on a missing dependency: the next
      // call retries it, and resolves once it is there.
      await expect(child.getState().getById("a")).resolves.toEqual({ id: "a", n: 1 });
      expect(dep.getState().loaded).toBe(true);
      expect(dep.getState().error).toBeNull();
      expect(depFetcher).toHaveBeenCalledTimes(2);
      expect(childFetcher).toHaveBeenCalledOnce();

      // Settled: later calls leave the dependency alone.
      await child.getState().ensureLoaded();
      expect(depFetcher).toHaveBeenCalledTimes(2);
    });

    it("keeps rejecting while the dependency keeps failing", async () => {
      const dep = createListStore<Foo, "id">({
        name: "dep",
        fetcher: async () => {
          throw new Error("dep down");
        },
        idKey: "id",
      });
      const child = createListStore<Foo, "id">({
        name: "child",
        fetcher: async () => [{ id: "a", n: 1 }],
        idKey: "id",
        dependencies: [{ ensureLoaded: () => dep.getState().ensureLoaded() }],
      });

      await expect(child.getState().ensureLoaded()).rejects.toThrow("dep down");
      await expect(child.getState().ensureLoaded()).rejects.toThrow("dep down");
      await expect(child.getState().getById("a")).rejects.toThrow("dep down");
      expect(child.getState().loaded).toBe(true);
    });
  });

  it("when its own fetch fails, records its own error and rejects with it, whatever the dependency does", async () => {
    const { dep, child, depFetch, childFetch } = pair();

    const pending = child.getState().ensureLoaded();
    childFetch.reject(new Error("own down"));
    depFetch.reject(new Error("dep down"));

    await expect(pending).rejects.toThrow("own down");
    expect(child.getState().loaded).toBe(false);
    expect(child.getState().error).toBe("own down");
    expect(dep.getState().error).toBe("dep down");
  });

  it("reset() while both are in flight discards the late list and owes nothing afterwards", async () => {
    const { child, depFetch, childFetch, childFetcher } = pair();

    const pending = child.getState().ensureLoaded();
    child.getState().reset();
    childFetch.resolve([{ id: "stale", n: 1 }]);
    depFetch.resolve([]);
    await pending.catch(() => {});

    expect(child.getState().loaded).toBe(false);
    expect(child.getState().data).toEqual([]);
    // A fresh load starts from scratch.
    void child.getState().ensureLoaded();
    expect(childFetcher).toHaveBeenCalledTimes(2);
  });
});
