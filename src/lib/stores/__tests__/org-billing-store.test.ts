import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ApiBilling, ApiOrganization } from "@/types/api";

const getOrg = vi.fn();
vi.mock("@/lib/api/organization", () => ({
  orgApi: { get: (...a: unknown[]) => getOrg(...a) },
}));

import { useOrgBillingStore, ORG_BILLING_MAX_AGE_MS } from "../org-billing-store";
import { useOrgStore } from "../org-store";

function org(org_id: string, billing: Partial<ApiBilling> | null = {}): ApiOrganization {
  return {
    org_id,
    name: org_id,
    users: ["u1"],
    created_at: 1,
    updated_at: 1,
    billing:
      billing === null
        ? null
        : {
            total_usage: 4,
            total_transactions: 10,
            usage_last_calculated_at: 0,
            subscription_status: "none",
            subscription_rate: null,
            subscription_interval: "monthly",
            subscription_cancel_at: null,
            ...billing,
          },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-23T00:00:00Z"));
  getOrg.mockReset();
  useOrgStore.setState({
    organizations: [
      { id: "o1", name: "Acme" },
      { id: "o2", name: "Globex" },
    ],
    activeOrgId: "o1",
  });
  useOrgBillingStore.getState().reset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("orgBillingStore", () => {
  it("loads the active organization's billing once, then answers from memory", async () => {
    getOrg.mockResolvedValue(org("o1"));

    await useOrgBillingStore.getState().ensureFresh();
    await useOrgBillingStore.getState().ensureFresh();

    expect(getOrg).toHaveBeenCalledOnce();
    expect(getOrg).toHaveBeenCalledWith("o1");
    expect(useOrgBillingStore.getState()).toMatchObject({
      orgId: "o1",
      loaded: true,
      loading: false,
      error: null,
    });
    expect(useOrgBillingStore.getState().billing?.total_transactions).toBe(10);
  });

  it("asks again once the answer is older than the maximum age", async () => {
    getOrg.mockResolvedValueOnce(org("o1", { total_usage: 4 }));
    getOrg.mockResolvedValueOnce(org("o1", { total_usage: 9 }));
    await useOrgBillingStore.getState().ensureFresh();

    vi.advanceTimersByTime(ORG_BILLING_MAX_AGE_MS - 1);
    await useOrgBillingStore.getState().ensureFresh();
    expect(getOrg).toHaveBeenCalledOnce();

    vi.advanceTimersByTime(1);
    await useOrgBillingStore.getState().ensureFresh();
    expect(getOrg).toHaveBeenCalledTimes(2);
    expect(useOrgBillingStore.getState().billing?.total_usage).toBe(9);
  });

  it("shares one request between callers that ask at the same time", async () => {
    getOrg.mockResolvedValue(org("o1"));

    await Promise.all([
      useOrgBillingStore.getState().ensureFresh(),
      useOrgBillingStore.getState().ensureFresh(),
    ]);

    expect(getOrg).toHaveBeenCalledOnce();
  });

  it("drops an answer that lands after an organization switch, and loads the new one", async () => {
    let answerStale: (o: ApiOrganization) => void = () => {};
    getOrg.mockImplementationOnce(
      () => new Promise<ApiOrganization>((r) => (answerStale = r))
    );
    const stale = useOrgBillingStore.getState().ensureFresh();

    // The switch resets every registered store, this one included.
    useOrgStore.getState().setActiveOrg("o2");
    expect(useOrgBillingStore.getState()).toMatchObject({ loaded: false, billing: null });

    getOrg.mockResolvedValueOnce(org("o2", { total_transactions: 50 }));
    await useOrgBillingStore.getState().ensureFresh();
    answerStale(org("o1"));
    await stale;

    expect(getOrg).toHaveBeenLastCalledWith("o2");
    expect(useOrgBillingStore.getState().orgId).toBe("o2");
    expect(useOrgBillingStore.getState().billing?.total_transactions).toBe(50);
  });

  it("keeps the last value and records the error when a refresh fails", async () => {
    getOrg.mockResolvedValueOnce(org("o1"));
    await useOrgBillingStore.getState().ensureFresh();
    getOrg.mockRejectedValueOnce(new Error("boom"));

    await expect(useOrgBillingStore.getState().refresh()).rejects.toThrow("boom");

    expect(useOrgBillingStore.getState()).toMatchObject({
      loaded: true,
      loading: false,
      error: "boom",
    });
    expect(useOrgBillingStore.getState().billing?.total_transactions).toBe(10);
  });

  it("reflect() takes billing fetched elsewhere, and ignores another organization's", async () => {
    useOrgBillingStore.getState().reflect(org("o2", { total_transactions: 99 }));
    expect(useOrgBillingStore.getState().loaded).toBe(false);

    useOrgBillingStore.getState().reflect(org("o1", { total_transactions: 30 }));
    expect(useOrgBillingStore.getState()).toMatchObject({ orgId: "o1", loaded: true });
    expect(useOrgBillingStore.getState().billing?.total_transactions).toBe(30);

    // Fresh: nothing to ask for.
    await useOrgBillingStore.getState().ensureFresh();
    expect(getOrg).not.toHaveBeenCalled();
  });

  it("does nothing without an active organization", async () => {
    useOrgStore.setState({ activeOrgId: null });
    await useOrgBillingStore.getState().ensureFresh();
    expect(getOrg).not.toHaveBeenCalled();
  });
});
