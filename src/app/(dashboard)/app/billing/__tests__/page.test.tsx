import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import type { ApiBilling, ApiOrganization } from "@/types/api";

// --- Aj page hooks: hand the test what the page registers --------------------
type PageData = {
  data: Record<string, unknown>;
  actions: Record<string, { description: string }>;
};
type ActionHandler = (key: string, args: Record<string, unknown>) => Promise<unknown>;
const page: { getData: (() => PageData) | null; doAction: ActionHandler | null } = {
  getData: null,
  doAction: null,
};
vi.mock("@ajentify/chat", () => ({
  useGetPageData: (getter: () => PageData) => {
    page.getData = getter;
  },
  useDoPageAction: (handler: ActionHandler) => {
    page.doAction = handler;
  },
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// --- API ---------------------------------------------------------------------
const getOrg = vi.fn();
const cancelSubscription = vi.fn();
const setAutoTopup = vi.fn();
vi.mock("@/lib/api/organization", () => ({
  orgApi: { get: (...a: unknown[]) => getOrg(...a) },
}));
vi.mock("@/lib/api/billing", () => ({
  billingApi: {
    listTransactions: async () => ({ transactions: [], next_cursor: null }),
    getPlans: async () => ({
      standard: { fee: 20, allowance: 20, interval: "month" },
      topup_tiers: [10, 50],
    }),
    cancelSubscription: (...a: unknown[]) => cancelSubscription(...a),
    setAutoTopup: (...a: unknown[]) => setAutoTopup(...a),
  },
  redirectToStripe: vi.fn(),
}));

import BillingPage from "../page";
import { useOrgStore } from "@/lib/stores/org-store";

function org(billing: Partial<ApiBilling> = {}): ApiOrganization {
  return {
    org_id: "o1",
    name: "Acme",
    users: ["u1"],
    created_at: 1,
    updated_at: 1,
    billing: {
      total_usage: 0,
      total_transactions: 0,
      usage_last_calculated_at: 0,
      subscription_status: "active",
      subscription_rate: 20,
      subscription_interval: "month",
      subscription_cancel_at: null,
      allowance: null,
      auto_topup: {
        enabled: false,
        threshold: null,
        amount: null,
        suspended: false,
        last_error: null,
      },
      ...billing,
    },
  };
}

async function renderPage() {
  render(<BillingPage />);
  await screen.findByText("Auto top-up");
}

const doPageAction = (key: string, args: Record<string, unknown> = {}) =>
  page.doAction!(key, args);

beforeEach(() => {
  page.getData = null;
  page.doAction = null;
  for (const m of [getOrg, cancelSubscription, setAutoTopup]) m.mockReset();
  useOrgStore.setState({ activeOrgId: "o1", organizations: [] });
  getOrg.mockResolvedValue(org());
  cancelSubscription.mockResolvedValue({ subscription_status: "active", cancel_at: 1_800_000_000 });
});

describe("/app/billing — Aj's cancel_plan page action", () => {
  it("opens a confirmation and cancels only when the user confirms", async () => {
    await renderPage();

    const result = await doPageAction("cancel_plan");

    expect(result).toMatchObject({ ok: true, status: "awaiting_user_confirmation" });
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Cancel your plan?")).toBeInTheDocument();
    expect(cancelSubscription).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel plan" }));

    await waitFor(() => expect(cancelSubscription).toHaveBeenCalledWith("o1"));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("cancels nothing when the user keeps the plan", async () => {
    await renderPage();

    await doPageAction("cancel_plan");
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep plan" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(cancelSubscription).not.toHaveBeenCalled();
  });

  it("refuses when a cancellation is already pending", async () => {
    getOrg.mockResolvedValue(org({ subscription_cancel_at: 1_800_000_000 }));
    await renderPage();

    expect(await doPageAction("cancel_plan")).toMatchObject({ ok: false });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(cancelSubscription).not.toHaveBeenCalled();
  });
});

describe("/app/billing — Aj's set_auto_topup page action", () => {
  it("shows the charge the user would authorize and saves only on confirm", async () => {
    setAutoTopup.mockResolvedValue(
      org({
        auto_topup: { enabled: true, threshold: 5, amount: 20, suspended: false, last_error: null },
      }),
    );
    await renderPage();

    const result = await doPageAction("set_auto_topup", { enabled: true, threshold: 5, amount: 20 });

    expect(result).toMatchObject({ ok: true, status: "awaiting_user_confirmation" });
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Turn on auto top-up?")).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      "you authorize Ajentify to automatically charge your saved card $20.00 whenever your balance falls below $5.00",
    );
    expect(setAutoTopup).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Authorize and turn on" }));

    await waitFor(() =>
      expect(setAutoTopup).toHaveBeenCalledWith("o1", { enabled: true, threshold: 5, amount: 20 }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // The card now shows what was confirmed.
    await waitFor(() => expect(screen.getByLabelText("Charge this amount")).toHaveValue(20));
  });

  it("saves nothing when the user declines", async () => {
    await renderPage();

    await doPageAction("set_auto_topup", { enabled: true, threshold: 5, amount: 20 });
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(setAutoTopup).not.toHaveBeenCalled();
  });

  it("refuses to turn on without a threshold and an amount", async () => {
    await renderPage();

    expect(await doPageAction("set_auto_topup", { enabled: true })).toMatchObject({ ok: false });
    expect(await doPageAction("set_auto_topup", { enabled: true, threshold: 5, amount: 0 })).toMatchObject({
      ok: false,
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(setAutoTopup).not.toHaveBeenCalled();
  });

  it("asks before turning it off too", async () => {
    getOrg.mockResolvedValue(
      org({
        auto_topup: { enabled: true, threshold: 5, amount: 20, suspended: false, last_error: null },
      }),
    );
    setAutoTopup.mockResolvedValue(org());
    await renderPage();

    await doPageAction("set_auto_topup", { enabled: false });
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Turn off auto top-up?")).toBeInTheDocument();
    expect(setAutoTopup).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Turn off" }));

    await waitFor(() => expect(setAutoTopup).toHaveBeenCalledWith("o1", { enabled: false }));
  });
});

describe("/app/billing — what Aj is told", () => {
  it("describes both actions as asking, not doing", async () => {
    await renderPage();

    const { data, actions } = page.getData!();
    expect(actions.cancel_plan.description).toContain("confirmation dialog");
    expect(actions.set_auto_topup.description).toContain("confirmation dialog");
    expect(String(data.note)).toContain("nothing changes until the user confirms");
  });
});
