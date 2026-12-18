"use client";

import { useEffect, useRef } from "react";

import { observeAjPanel } from "@/lib/aj/panel-inset";

/**
 * Publishes where the docked Aj panel is (`@/lib/aj/panel-inset`), so dialogs
 * open beside it instead of over it. Render it once, inside `<AjChatPanel>`
 * next to the page: the panel is found from this element's own position in
 * the DOM. Renders nothing visible.
 */
export function AjPanelInset() {
  const anchorRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!anchorRef.current) return;
    return observeAjPanel(anchorRef.current);
  }, []);

  return <span ref={anchorRef} hidden data-slot="aj-panel-inset" />;
}
