"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Wallet } from "lucide-react";
import { useOrgStore } from "@/lib/stores/org-store";
import { useOrgBillingStore } from "@/lib/stores/org-billing-store";
import { cn, formatCurrency } from "@/lib/utils";
import {
  balanceLabel,
  balanceLevel,
  computeBalance,
  type BalanceLevel,
} from "./utils";

const levelClass: Record<BalanceLevel, string> = {
  ok: "border-border text-foreground hover:bg-muted",
  low: "border-amber-500/50 bg-amber-500/10 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300",
  empty:
    "border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/20",
};

const levelNote: Record<BalanceLevel, string> = {
  ok: "",
  low: " Running low.",
  empty: " No credit left.",
};

/**
 * The active organization's balance in the top bar, on every dashboard page.
 * It links to the billing page, turns amber when the balance runs low and
 * red when it is used up.
 *
 * It asks for the balance when the organization changes, and again on a
 * route change or when the tab comes back into view if the last answer is
 * over a minute old. It renders nothing until the first answer, and for an
 * organization with no billing block.
 */
export function BalancePill({ className }: { className?: string }) {
  const orgId = useOrgStore((s) => s.activeOrgId);
  const billing = useOrgBillingStore((s) => s.billing);
  const billingOrgId = useOrgBillingStore((s) => s.orgId);
  const ensureFresh = useOrgBillingStore((s) => s.ensureFresh);
  const pathname = usePathname();

  useEffect(() => {
    if (!orgId) return;
    // A failed read keeps the last value; the billing page reports errors.
    void ensureFresh().catch(() => {});
  }, [orgId, pathname, ensureFresh]);

  useEffect(() => {
    if (!orgId) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void ensureFresh().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [orgId, ensureFresh]);

  if (!orgId || !billing || billingOrgId !== orgId) return null;

  const balance = computeBalance(billing);
  const level = balanceLevel(balance);
  const amount = formatCurrency(balance);
  const label = balanceLabel(billing.subscription_status);
  const description = `${label}: ${amount}.${levelNote[level]}`;

  return (
    <Link
      href="/app/billing"
      title={description}
      aria-label={`${description} Open billing.`}
      data-level={level}
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-sm font-medium tabular-nums transition-colors",
        levelClass[level],
        className
      )}
    >
      <Wallet className="hidden size-4 opacity-70 sm:block" aria-hidden />
      <span>{amount}</span>
    </Link>
  );
}
