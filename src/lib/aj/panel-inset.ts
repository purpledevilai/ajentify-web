import { create } from "zustand";

/**
 * Where the docked Aj panel is, so that a dialog can stay clear of it: the
 * user reads in the panel what Aj tells them to type into the dialog.
 *
 * `observeAjPanel` measures the panel and publishes the result twice: as two
 * CSS variables on `<html>` that `ui/dialog.tsx` and `globals.css` position
 * with, and in the store below, which tells React whether dialogs make room
 * at all. The panel is the `.aj-panel-chat` element that `ChatPanel`
 * (`@ajentify/chat/ui`, inline variant) renders as the last child of
 * `.aj-panel-host` while it is open on a wide screen. On a small screen the
 * panel is a sheet and there is no such element.
 */

/** Pixels from the panel's left edge to the right edge of the viewport. */
export const AJ_PANEL_INSET_VAR = "--aj-panel-inset";
/** Pixels from the top of the viewport to the panel's top edge (the top bar is above it). */
export const AJ_PANEL_TOP_VAR = "--aj-panel-top";

const PANEL_HOST_SELECTOR = ".aj-panel-host";
const PANEL_SELECTOR = ".aj-panel-chat";

/**
 * The narrowest strip left of the panel that a dialog is still placed in: a
 * 320px popup with a 1rem margin on each side. With less room than this (a
 * wide panel on a narrow window) dialogs cover the panel as they did before.
 */
export const MIN_DIALOG_AREA_PX = 352;

interface AjPanelInsetState {
  /** Width that dialogs leave free on the right for the panel. 0 when they do not make room. */
  inset: number;
  /** Top edge of the panel in the viewport. 0 when `inset` is 0. */
  top: number;
  /** Dialogs that are open beside the panel right now. */
  dialogsBesidePanel: number;
}

export const useAjPanelInsetStore = create<AjPanelInsetState>(() => ({
  inset: 0,
  top: 0,
  dialogsBesidePanel: 0,
}));

/**
 * The inset dialogs honour for a panel whose left edge is `panelLeft` pixels
 * into a viewport `viewportWidth` wide. 0 when the panel leaves too little
 * room for a dialog.
 */
export function resolveAjPanelInset(panelLeft: number, viewportWidth: number): number {
  const inset = viewportWidth - panelLeft;
  if (inset <= 0 || panelLeft < MIN_DIALOG_AREA_PX) return 0;
  return inset;
}

function publish(inset: number, top: number) {
  const style = document.documentElement.style;
  style.setProperty(AJ_PANEL_INSET_VAR, `${inset}px`);
  style.setProperty(AJ_PANEL_TOP_VAR, `${top}px`);
  const state = useAjPanelInsetStore.getState();
  if (state.inset !== inset || state.top !== top) {
    useAjPanelInsetStore.setState({ inset, top });
  }
}

/**
 * Keep the variables and the store in step with the panel for as long as the
 * returned function has not been called. `anchor` is any element rendered
 * inside `ChatPanel`'s children: the panel is looked up from it, so nothing
 * outside the dashboard is ever measured.
 */
export function observeAjPanel(anchor: Element): () => void {
  let host: Element | null = null;
  let panel: HTMLElement | null = null;

  function measure() {
    if (!host || !panel) {
      publish(0, 0);
      return;
    }
    // The panel slides in with a transform, which moves its bounding box but
    // not its layout: take the edge from the host and the width from layout.
    const hostRect = host.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const inset = resolveAjPanelInset(hostRect.right - panel.offsetWidth, viewportWidth);
    publish(inset, inset > 0 ? Math.max(0, hostRect.top) : 0);
  }

  // jsdom has no ResizeObserver; every browser the dashboard supports does.
  const resizeObserver =
    typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
  const mutationObserver = new MutationObserver(sync);

  function sync() {
    const nextHost = anchor.closest(PANEL_HOST_SELECTOR);
    if (nextHost !== host) {
      mutationObserver.disconnect();
      host = nextHost;
      // The panel is a direct child of the host, there only while it is open.
      if (host) mutationObserver.observe(host, { childList: true });
    }
    const nextPanel = host?.querySelector<HTMLElement>(`:scope > ${PANEL_SELECTOR}`) ?? null;
    if (nextPanel !== panel) {
      if (panel) resizeObserver?.unobserve(panel);
      panel = nextPanel;
      if (panel) resizeObserver?.observe(panel);
    }
    measure();
  }

  // The window's width decides whether the panel is docked or a sheet, and
  // how much room is left beside it.
  window.addEventListener("resize", sync);
  sync();

  return () => {
    window.removeEventListener("resize", sync);
    mutationObserver.disconnect();
    resizeObserver?.disconnect();
    const style = document.documentElement.style;
    style.removeProperty(AJ_PANEL_INSET_VAR);
    style.removeProperty(AJ_PANEL_TOP_VAR);
    useAjPanelInsetStore.setState({ inset: 0, top: 0 });
  };
}

/** Whether `target` is inside the docked panel. */
export function isInAjPanel(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(PANEL_SELECTOR) !== null;
}

/**
 * A dialog beside the panel calls this once it is shown and calls the
 * returned function when it is gone. While any is open the dashboard layout
 * makes the page behind the backdrop inert (`useDialogCoversPage`).
 */
export function dialogOpenedBesideAjPanel(): () => void {
  useAjPanelInsetStore.setState((s) => ({ dialogsBesidePanel: s.dialogsBesidePanel + 1 }));
  let closed = false;
  return () => {
    if (closed) return;
    closed = true;
    useAjPanelInsetStore.setState((s) => ({ dialogsBesidePanel: s.dialogsBesidePanel - 1 }));
  };
}

/** True while dialogs make room for the docked panel instead of covering it. */
export function useDialogsStayBesideAjPanel(): boolean {
  return useAjPanelInsetStore((s) => s.inset > 0);
}

/**
 * True while a dialog is open beside the panel. Its backdrop covers the
 * sidebar, the top bar and the page, but the keyboard could still walk into
 * them from the panel, so the layout marks those three inert.
 */
export function useDialogCoversPage(): boolean {
  return useAjPanelInsetStore((s) => s.inset > 0 && s.dialogsBesidePanel > 0);
}
