import { describe, it, expect, vi, beforeEach } from "vitest";
import { createListStore } from "../store-factory";
import { useOrgStore } from "../org-store";

interface Row {
  id: string;
}

const ACME = { id: "o1", name: "Acme" };
const GLOBEX = { id: "o2", name: "Globex" };

/** A list store that fetches for whichever org is active, like the real ones. */
function orgScopedStore() {
  const fetcher = vi.fn(async (): Promise<Row[]> => [
    { id: `row-of-${useOrgStore.getState().activeOrgId}` },
  ]);
  const store = createListStore<Row, "id">({ name: "rows", idKey: "id", fetcher });
  return { store, fetcher };
}

beforeEach(() => {
  useOrgStore.setState({ organizations: [], activeOrgId: null });
});

describe("orgStore.setOrganizations", () => {
  it("keeps an active org the user still belongs to, and the lists loaded for it", async () => {
    const { store, fetcher } = orgScopedStore();
    useOrgStore.setState({ activeOrgId: "o2" });
    await store.getState().ensureLoaded();

    useOrgStore.getState().setOrganizations([ACME, GLOBEX]);

    expect(useOrgStore.getState().activeOrgId).toBe("o2");
    expect(store.getState().loaded).toBe(true);
    expect(store.getState().data).toEqual([{ id: "row-of-o2" }]);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("picks the first org when none was active, without resetting anything", async () => {
    const { store } = orgScopedStore();
    store.getState().upsert({ id: "kept" });

    useOrgStore.getState().setOrganizations([ACME, GLOBEX]);

    expect(useOrgStore.getState().activeOrgId).toBe("o1");
    expect(store.getState().data).toEqual([{ id: "kept" }]);
  });

  it("replaces an active org the user no longer belongs to and drops what was asked for it", async () => {
    const { store, fetcher } = orgScopedStore();
    // A persisted choice from an earlier session, since removed from the org.
    useOrgStore.setState({ activeOrgId: "gone" });
    // A page mounted and asked before the org list was checked.
    let answerStale: (rows: Row[]) => void = () => {};
    fetcher.mockImplementationOnce(() => new Promise<Row[]>((r) => (answerStale = r)));
    const stale = store.getState().ensureLoaded();

    useOrgStore.getState().setOrganizations([ACME, GLOBEX]);

    expect(useOrgStore.getState().activeOrgId).toBe("o1");
    expect(store.getState()).toMatchObject({ loaded: false, loading: false, data: [] });

    // The page asks again for the replacement org: a new request, not the old one.
    const fresh = store.getState().ensureLoaded();
    expect(fetcher).toHaveBeenCalledTimes(2);
    answerStale([{ id: "row-of-gone" }]);
    await stale;
    await expect(fresh).resolves.toEqual([{ id: "row-of-o1" }]);
    expect(store.getState().data).toEqual([{ id: "row-of-o1" }]);
  });

  it("clears the active org when the user has no organization left", () => {
    useOrgStore.setState({ activeOrgId: "gone" });
    useOrgStore.getState().setOrganizations([]);
    expect(useOrgStore.getState().activeOrgId).toBeNull();
  });
});
