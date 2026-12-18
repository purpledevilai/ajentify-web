import { create } from "zustand";

/**
 * Where the Aj panel is, so that the dashboard and its dialogs can stay clear
 * of it. On a wide screen Aj is a floating card at the right edge of the
 * window (`.aj-float` in `globals.css`): the dashboard moves over to make room
 * for it, and a dialog opens in the room that is left, under the card, so the
 * user can read in the panel what Aj tells them to type into the dialog.
 *
 * `observeAjPanel` measures the panel and publishes the result twice: as CSS
 * variables on `<html>` that the layout, `ui/dialog.tsx` and `globals.css`
 * position with, and in the store below, which tells React whether dialogs
 * make room at all. The panel is the `.aj-panel-chat` element that `ChatPanel`
 * (`@ajentify/chat/ui`, inline variant) renders as the last child of
 * `.aj-panel-host` while it is open on a wide screen. On a small screen the
 * panel is a sheet and there is no such element.
 */

/** Pixels the dashboard leaves free on the right for the panel. `0px` when there is no panel. */
export const AJ_PANEL_ROOM_VAR = "--aj-panel-room";
/** Pixels a dialog leaves free on the right for the panel. `0px` when dialogs do not make room. */
export const AJ_PANEL_INSET_VAR = "--aj-panel-inset";
/**
 * The panel's z-index. Above a dialog's backdrop while dialogs make room for
 * it, so it stays bright and usable; below it when they cannot (a wide panel
 * in a narrow window), where the dialog covers the panel as any modal would.
 */
export const AJ_PANEL_LAYER_VAR = "--aj-panel-layer";
/** Dialog backdrops and popups are `z-50` (`ui/dialog.tsx`). */
export const AJ_PANEL_LAYER_ABOVE_DIALOGS = 60;
export const AJ_PANEL_LAYER_BELOW_DIALOGS = 40;

/** On the panel while it floats out, just before it is removed. It no longer takes room. */
export const AJ_FLOAT_LEAVING_CLASS = "aj-float-leaving";

const PANEL_HOST_SELECTOR = ".aj-panel-host";
const PANEL_SELECTOR = ".aj-panel-chat";

/**
 * The narrowest strip left of the panel that a dialog is still placed in: a
 * 320px popup with a 1rem margin on each side. With less room than this (a
 * wide panel on a narrow window) dialogs cover the panel as they did before.
 */
export const MIN_DIALOG_AREA_PX = 352;

interface AjPanelInsetState {
  /** Width the dashboard leaves free on the right for the panel. 0 when there is no panel. */
  room: number;
  /** Width that dialogs leave free on the right for the panel. 0 when they do not make room. */
  inset: number;
  /** Dialogs that are open beside the panel right now. */
  dialogsBesidePanel: number;
}

export const useAjPanelInsetStore = create<AjPanelInsetState>(() => ({
  room: 0,
  inset: 0,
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

function publish(room: number, inset: number) {
  const style = document.documentElement.style;
  style.setProperty(AJ_PANEL_ROOM_VAR, `${room}px`);
  style.setProperty(AJ_PANEL_INSET_VAR, `${inset}px`);
  style.setProperty(
    AJ_PANEL_LAYER_VAR,
    String(inset > 0 ? AJ_PANEL_LAYER_ABOVE_DIALOGS : AJ_PANEL_LAYER_BELOW_DIALOGS)
  );
  const state = useAjPanelInsetStore.getState();
  if (state.room !== room || state.inset !== inset) {
    useAjPanelInsetStore.setState({ room, inset });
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
    // A panel that is floating out has given its room back already, so the
    // dashboard closes up while it goes.
    if (!host || !panel || panel.classList.contains(AJ_FLOAT_LEAVING_CLASS)) {
      publish(0, 0);
      return;
    }
    const viewportWidth = document.documentElement.clientWidth;
    // The panel floats in with a transform, which moves its bounding box but
    // not its layout: take its left edge from layout. Floating, it is fixed
    // to the window's right edge; otherwise it is the last column of the host.
    const style = window.getComputedStyle(panel);
    const left =
      style.position === "fixed"
        ? viewportWidth - (Number.parseFloat(style.right) || 0) - panel.offsetWidth
        : host.getBoundingClientRect().right - panel.offsetWidth;
    publish(Math.max(0, viewportWidth - left), resolveAjPanelInset(left, viewportWidth));
  }

  // jsdom has no ResizeObserver; every browser the dashboard supports does.
  const resizeObserver =
    typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
  const mutationObserver = new MutationObserver(sync);

  function sync() {
    const nextHost = anchor.closest(PANEL_HOST_SELECTOR);
    // The panel is a direct child of the host, there only while it is open.
    const nextPanel = nextHost?.querySelector<HTMLElement>(`:scope > ${PANEL_SELECTOR}`) ?? null;
    if (nextHost !== host || nextPanel !== panel) {
      if (panel) resizeObserver?.unobserve(panel);
      mutationObserver.disconnect();
      host = nextHost;
      panel = nextPanel;
      if (host) mutationObserver.observe(host, { childList: true });
      if (panel) {
        // Its class says when it starts to float out.
        mutationObserver.observe(panel, { attributes: true, attributeFilter: ["class"] });
        resizeObserver?.observe(panel);
      }
    }
    measure();
  }

  // The window's width decides whether the panel floats or is a sheet, and
  // how much room is left beside it.
  window.addEventListener("resize", sync);
  sync();

  return () => {
    window.removeEventListener("resize", sync);
    mutationObserver.disconnect();
    resizeObserver?.disconnect();
    const style = document.documentElement.style;
    style.removeProperty(AJ_PANEL_ROOM_VAR);
    style.removeProperty(AJ_PANEL_INSET_VAR);
    style.removeProperty(AJ_PANEL_LAYER_VAR);
    useAjPanelInsetStore.setState({ room: 0, inset: 0 });
  };
}

/** Whether `target` is inside the panel. */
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

/** True while dialogs make room for the panel instead of covering it. */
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
