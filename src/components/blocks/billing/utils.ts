import type { ApiBilling } from "@/types/api";

/**
 * Balance is never stored — it's derived from the two scalars the backend
 * serializes (contract doc 14 §1). Both are already USD dollars.
 */
export function computeBalance(
  billing: ApiBilling | null | undefined
): number {
  if (!billing) return 0;
  return billing.total_transactions - billing.total_usage;
}

/** What the balance is called, by subscription state (see `BalanceCard`). */
export function balanceLabel(status: ApiBilling["subscription_status"]): string {
  if (status === "none") return "Free trial credit";
  if (status === "canceled") return "Remaining credit";
  return "Available credit";
}

/** Below this many USD the balance is shown as running low. */
export const LOW_BALANCE_USD = 2;

export type BalanceLevel = "ok" | "low" | "empty";

/**
 * `empty` at zero or below: that is where the backend starts refusing
 * requests (`has_positive_balance`), unless the organization is exempt, which
 * the API does not tell the front end. `low` under `LOW_BALANCE_USD`.
 */
export function balanceLevel(balance: number): BalanceLevel {
  if (balance <= 0) return "empty";
  if (balance < LOW_BALANCE_USD) return "low";
  return "ok";
}

/** Format a unix-seconds timestamp as a human date, or an em dash if absent. */
export function formatUnixDate(unix: number | null | undefined): string {
  if (!unix) return "—";
  return new Date(unix * 1000).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

/**
 * Allowance usage this cycle: how much of the monthly free grant has been
 * consumed. `used = total_usage − usage_at_grant` (clamped to the grant),
 * `granted = allowance.granted_this_cycle` (doc 13 §3.2).
 */
export function allowanceUsage(billing: ApiBilling | null | undefined): {
  used: number;
  granted: number;
} | null {
  const a = billing?.allowance;
  if (!a) return null;
  const granted = a.granted_this_cycle;
  const rawUsed = billing!.total_usage - a.usage_at_grant;
  const used = Math.min(Math.max(rawUsed, 0), granted);
  return { used, granted };
}
