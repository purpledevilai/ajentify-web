import { cn, formatCurrency } from "@/lib/utils";

export type ContextUsageLevel = "ok" | "warning" | "danger";

/** At or above this share of the context window the meter turns to a warning. */
export const CONTEXT_USAGE_WARNING_AT = 80;
/** At or above this share of the context window the meter turns destructive. */
export const CONTEXT_USAGE_DANGER_AT = 95;

/**
 * A context-window percentage as text: a whole number, except that anything
 * above 0 and below 1 reads "<1%" rather than a misleading "0%". Values over
 * 100 are shown as they are ("120%"); only the meter's fill is capped.
 */
export function formatContextPercentage(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0%";
  if (value < 1) return "<1%";
  return `${Math.round(value)}%`;
}

/** How close to full the context window is, from the unrounded percentage. */
export function contextUsageLevel(value: number): ContextUsageLevel {
  if (value >= CONTEXT_USAGE_DANGER_AT) return "danger";
  if (value >= CONTEXT_USAGE_WARNING_AT) return "warning";
  return "ok";
}

const FILL_CLASS: Record<ContextUsageLevel, string> = {
  ok: "bg-primary",
  warning: "bg-amber-500",
  danger: "bg-destructive",
};

const TEXT_CLASS: Record<ContextUsageLevel, string> = {
  ok: "",
  warning: "text-amber-600 dark:text-amber-400",
  danger: "text-destructive",
};

function isNumber(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export interface ContextUsageProps {
  /** How full the model's context window is, 0–100. */
  percentage?: number | null;
  /** Cumulative cost of the conversation in USD. */
  cost?: number | null;
  className?: string;
}

/**
 * A conversation's usage: how full the model's context window is (a thin
 * meter and "Context 42%") and what the conversation has cost so far.
 * Presentational only: the caller supplies both numbers, and either may be
 * missing. Renders nothing when both are.
 */
export function ContextUsage({ percentage, cost, className }: ContextUsageProps) {
  const hasPercentage = isNumber(percentage);
  const hasCost = isNumber(cost);
  if (!hasPercentage && !hasCost) return null;

  return (
    <span
      data-slot="context-usage"
      className={cn(
        "text-muted-foreground inline-flex min-w-0 items-center gap-3 text-xs whitespace-nowrap tabular-nums",
        className
      )}
    >
      {hasPercentage && <ContextMeter percentage={percentage} />}
      {hasCost && <span data-slot="context-usage-cost">{formatCurrency(cost)}</span>}
    </span>
  );
}

function ContextMeter({ percentage }: { percentage: number }) {
  const level = contextUsageLevel(percentage);
  const text = formatContextPercentage(percentage);
  // The meter's range is 0–100; a reading outside it still shows in the text.
  const filled = Math.min(100, Math.max(0, percentage));
  return (
    <span
      data-slot="context-usage-percentage"
      data-level={level}
      className="inline-flex min-w-0 items-center gap-1.5"
    >
      <span
        role="meter"
        aria-label="Context window used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={filled}
        aria-valuetext={text}
        className="bg-muted block h-1.5 w-16 shrink-0 overflow-hidden rounded-full"
      >
        <span
          className={cn(
            "block h-full rounded-full transition-[width] duration-300",
            FILL_CLASS[level]
          )}
          style={{ width: `${filled}%` }}
        />
      </span>
      <span className={TEXT_CLASS[level]}>Context {text}</span>
    </span>
  );
}
