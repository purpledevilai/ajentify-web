import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ApiIntegration } from "@/types/api";

const list = vi.fn();
const authCode = vi.fn();
const remove = vi.fn();
vi.mock("@/lib/api/integrations", () => ({
  integrationsApi: {
    list: (...a: unknown[]) => list(...a),
    listTypes: vi.fn(),
    authCode: (...a: unknown[]) => authCode(...a),
    delete: (...a: unknown[]) => remove(...a),
  },
}));

import { integrationsActions, useIntegrationsStore } from "../integrations-store";
import { useOrgStore } from "../org-store";

function integration(over: Partial<ApiIntegration> = {}): ApiIntegration {
  return {
    integration_id: "int_1",
    org_id: "o1",
    type: "gmail",
    provider: "google",
    account: "jane@example.com",
    granted_scopes: [],
    access: ["read", "write"],
    status: "active",
    created_at: 1,
    updated_at: 1,
    ...over,
  };
}

beforeEach(() => {
  list.mockReset();
  authCode.mockReset();
  remove.mockReset();
  useIntegrationsStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
});

describe("integrations store", () => {
  it("loads the active org's integrations", async () => {
    list.mockResolvedValue({ integrations: [integration()] });
    await useIntegrationsStore.getState().ensureLoaded();
    expect(list).toHaveBeenCalledWith("o1");
    expect(useIntegrationsStore.getState().data).toEqual([integration()]);
  });

  it("completeAuth exchanges the code and adds the integration", async () => {
    list.mockResolvedValue({ integrations: [integration()] });
    await useIntegrationsStore.getState().ensureLoaded();
    const added = integration({ integration_id: "int_2", type: "outlook" });
    authCode.mockResolvedValue(added);

    const res = await integrationsActions.completeAuth({ code: "c", state: "s" });

    expect(authCode).toHaveBeenCalledWith({ code: "c", state: "s" });
    expect(res).toEqual(added);
    expect(useIntegrationsStore.getState().data.map((i) => i.integration_id)).toEqual([
      "int_1",
      "int_2",
    ]);
  });

  it("completeAuth replaces the row when the same integration is reconnected", async () => {
    list.mockResolvedValue({
      integrations: [integration({ status: "needs_reauth", access: ["read"] })],
    });
    await useIntegrationsStore.getState().ensureLoaded();
    authCode.mockResolvedValue(integration({ updated_at: 9 }));

    await integrationsActions.completeAuth({ code: "c", state: "s" });

    const data = useIntegrationsStore.getState().data;
    expect(data).toHaveLength(1);
    expect(data[0].status).toBe("active");
    expect(data[0].access).toEqual(["read", "write"]);
  });

  it("completeAuth survives a first list fetch that predates the new row", async () => {
    // The dashboard's boot fetch is still in flight when the exchange returns.
    let resolveList!: (v: { integrations: ApiIntegration[] }) => void;
    list.mockReturnValue(
      new Promise((resolve) => {
        resolveList = resolve;
      })
    );
    const boot = useIntegrationsStore.getState().ensureLoaded();
    authCode.mockResolvedValue(integration({ integration_id: "int_new" }));

    const done = integrationsActions.completeAuth({ code: "c", state: "s" });
    resolveList({ integrations: [integration()] });
    await Promise.all([boot, done]);

    expect(useIntegrationsStore.getState().data.map((i) => i.integration_id)).toEqual([
      "int_1",
      "int_new",
    ]);
  });

  it("completeAuth keeps another org's integration out of this org's list", async () => {
    list.mockResolvedValue({ integrations: [] });
    await useIntegrationsStore.getState().ensureLoaded();
    authCode.mockResolvedValue(integration({ org_id: "o2" }));

    const res = await integrationsActions.completeAuth({ code: "c", state: "s" });

    expect(res.org_id).toBe("o2");
    expect(useIntegrationsStore.getState().data).toEqual([]);
  });

  it("delete calls the API and drops the row; a failed delete keeps it", async () => {
    list.mockResolvedValue({ integrations: [integration()] });
    await useIntegrationsStore.getState().ensureLoaded();

    remove.mockRejectedValueOnce(new Error("nope"));
    await expect(integrationsActions.delete("int_1")).rejects.toThrow("nope");
    expect(useIntegrationsStore.getState().data).toHaveLength(1);

    remove.mockResolvedValueOnce(undefined);
    await integrationsActions.delete("int_1");
    expect(remove).toHaveBeenLastCalledWith("int_1");
    expect(useIntegrationsStore.getState().data).toEqual([]);
  });

  it("no longer offers create or update", () => {
    expect(Object.keys(integrationsActions).sort()).toEqual(["completeAuth", "delete"]);
  });
});
