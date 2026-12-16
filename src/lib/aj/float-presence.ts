import { useEffect, useState } from "react";

/** On the Aj panel on a wide screen: a floating card (`globals.css`). */
export const AJ_FLOAT_CLASS = "aj-float";

/** How long the panel takes to float out. Matches `aj-float-out` in `globals.css`. */
export const AJ_FLOAT_OUT_MS = 180;

/** Whether floating out is animated here: not for the small-screen sheet, not with reduced motion. */
function floatsOut(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return (
    window.matchMedia("(min-width: 768px)").matches &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Lets the Aj panel float out before it is removed. `ChatPanel` unmounts its
 * panel the moment it is closed, so the shell keeps it open (`present`) a
 * little longer and marks it `leaving` for that time.
 */
export function useAjFloatPresence(open: boolean): { present: boolean; leaving: boolean } {
  const [present, setPresent] = useState(open);
  // Opening shows it at once, also while it is still floating out.
  if (open && !present) setPresent(true);
  const leaving = present && !open;

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => setPresent(false), floatsOut() ? AJ_FLOAT_OUT_MS : 0);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  return { present, leaving };
}
