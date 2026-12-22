import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import type { ApiBilling, ApiOrganization } from "@/types/api";

let pathname = "/app/agents";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

const getOrg = vi.fn();
vi.mock("@/lib/api/organization", () => ({
  orgApi: { get: (...a: unknown[]) => getOrg(...a) },
}));

import { BalancePill } from "../balance-pill";
import { balanceLevel, LOW_BALANCE_USD } from "../utils";
import { useOrgStore } from "@/lib/stores/org-store";
import { useOrgBillingStore } from "@/lib/stores/org-billing-store";

function org(billing: Partial<ApiBilling> | null = {}, org_id = "o1"): ApiOrganization {
  return {
    org_id,
    name: "Acme",
    users: ["u1"],
    created_at: 1,
    updated_at: 1,
    billing:
      billing === null
        ? null
        : {
            total_usage: 0,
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
  pathname = "/app/agents";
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

describe("balanceLevel", () => {
  it("is empty at zero and below, low under the threshold, ok from it", () => {
    expect(balanceLevel(-0.42)).toBe("empty");
    expect(balanceLevel(0)).toBe("empty");
    expect(balanceLevel(0.01)).toBe("low");
    expect(balanceLevel(LOW_BALANCE_USD - 0.01)).toBe("low");
    expect(balanceLevel(LOW_BALANCE_USD)).toBe("ok");
  });
});

describe("BalancePill", () => {
  it("shows the active organization's balance as a link to billing", async () => {
    getOrg.mockResolvedValue(org({ total_transactions: 10, total_usage: 3.5 }));
    render(<BalancePill />);

    const link = await screen.findByRole("link");
    expect(getOrg).toHaveBeenCalledWith("o1");
    expect(link).toHaveAttribute("href", "/app/billing");
    expect(link).toHaveTextContent("$6.50");
    expect(link).toHaveAttribute("data-level", "ok");
    expect(link).toHaveAccessibleName("Free trial credit: $6.50. Open billing.");
  });

  it("renders nothing until the balance is known, or when the organization has no billing", async () => {
    getOrg.mockResolvedValue(org(null));
    const { container } = render(<BalancePill />);
    expect(container).toBeEmptyDOMElement();

    await waitFor(() => expect(useOrgBillingStore.getState().loaded).toBe(true));
    expect(container).toBeEmptyDOMElement();
  });

  it("marks a low balance", async () => {
    getOrg.mockResolvedValue(org({ total_transactions: 10, total_usage: 9 }));
    render(<BalancePill />);

    const link = await screen.findByRole("link");
    expect(link).toHaveTextContent("$1.00");
    expect(link).toHaveAttribute("data-level", "low");
    expect(link).toHaveAccessibleName(
      "Free trial credit: $1.00. Running low. Open billing."
    );
  });

  it("marks a used-up balance, shown negative", async () => {
    getOrg.mockResolvedValue(
      org({ total_transactions: 10, total_usage: 10.42, subscription_status: "active" })
    );
    render(<BalancePill />);

    const link = await screen.findByRole("link");
    expect(link).toHaveTextContent("-$0.42");
    expect(link).toHaveAttribute("data-level", "empty");
    expect(link.className).toContain("text-destructive");
    expect(link).toHaveAccessibleName(
      "Available credit: -$0.42. No credit left. Open billing."
    );
  });

  it("does not ask again on a route change while the answer is fresh, and does once it is stale", async () => {
    getOrg.mockResolvedValueOnce(org({ total_usage: 1 }));
    getOrg.mockResolvedValueOnce(org({ total_usage: 4 }));
    const { rerender } = render(<BalancePill />);
    expect(await screen.findByRole("link")).toHaveTextContent("$9.00");

    pathname = "/app/tools";
    rerender(<BalancePill />);
    expect(getOrg).toHaveBeenCalledOnce();

    // Over a minute later.
    act(() => {
      useOrgBillingStore.setState({ fetchedAt: Date.now() - 61_000 });
    });
    pathname = "/app/usage";
    rerender(<BalancePill />);

    await waitFor(() => expect(screen.getByRole("link")).toHaveTextContent("$6.00"));
    expect(getOrg).toHaveBeenCalledTimes(2);
  });

  it("asks again when the tab comes back into view with a stale answer", async () => {
    getOrg.mockResolvedValueOnce(org({ total_usage: 1 }));
    getOrg.mockResolvedValueOnce(org({ total_usage: 2 }));
    render(<BalancePill />);
    await screen.findByRole("link");

    act(() => {
      useOrgBillingStore.setState({ fetchedAt: Date.now() - 61_000 });
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await waitFor(() => expect(screen.getByRole("link")).toHaveTextContent("$8.00"));
  });

  it("loads the new organization's balance after a switch, never showing the old one for it", async () => {
    getOrg.mockResolvedValueOnce(org({ total_usage: 1 }, "o1"));
    let answer: (o: ApiOrganization) => void = () => {};
    getOrg.mockImplementationOnce(
      () => new Promise<ApiOrganization>((r) => (answer = r))
    );
    render(<BalancePill />);
    await screen.findByRole("link");

    act(() => {
      useOrgStore.getState().setActiveOrg("o2");
    });
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    await waitFor(() => expect(getOrg).toHaveBeenLastCalledWith("o2"));

    await act(async () => {
      answer(org({ total_transactions: 50, total_usage: 0 }, "o2"));
    });
    expect(await screen.findByRole("link")).toHaveTextContent("$50.00");
  });

  it("keeps showing the last balance when a later read fails", async () => {
    getOrg.mockResolvedValueOnce(org({ total_usage: 1 }));
    getOrg.mockRejectedValueOnce(new Error("offline"));
    const { rerender } = render(<BalancePill />);
    await screen.findByRole("link");

    act(() => {
      useOrgBillingStore.setState({ fetchedAt: Date.now() - 61_000 });
    });
    pathname = "/app/tools";
    rerender(<BalancePill />);

    await waitFor(() => expect(useOrgBillingStore.getState().error).toBe("offline"));
    expect(screen.getByRole("link")).toHaveTextContent("$9.00");
  });
});
