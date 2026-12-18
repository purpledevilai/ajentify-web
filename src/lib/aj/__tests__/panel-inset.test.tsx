import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, renderHook, waitFor } from "@testing-library/react";

import { AjPanelInset } from "@/components/chat/aj-panel-inset";
import {
  AJ_FLOAT_LEAVING_CLASS,
  AJ_PANEL_INSET_VAR,
  AJ_PANEL_LAYER_ABOVE_DIALOGS,
  AJ_PANEL_LAYER_BELOW_DIALOGS,
  AJ_PANEL_LAYER_VAR,
  AJ_PANEL_ROOM_VAR,
  MIN_DIALOG_AREA_PX,
  dialogOpenedBesideAjPanel,
  isInAjPanel,
  resolveAjPanelInset,
  useAjPanelInsetStore,
  useDialogCoversPage,
  useDialogsStayBesideAjPanel,
} from "../panel-inset";

// --- A dashboard the size of a laptop screen ---------------------------------
// jsdom lays nothing out, so the sizes the measurement reads are set by hand:
// the viewport's width, the host's box and the panel's layout width. The
// floating panel is fixed 12px from the window's right edge, as `.aj-float`
// in `globals.css` places it; jsdom reads that from the inline style.

const VIEWPORT_WIDTH = 1440;
const FLOAT_GAP = 12;

let viewportWidth = VIEWPORT_WIDTH;
/** The ResizeObserver callbacks the measurement registered, to fire by hand. */
let resizeCallbacks: Array<() => void> = [];
let observedByResize: Element[] = [];

function setLayoutWidth(el: HTMLElement, width: number) {
  Object.defineProperty(el, "offsetWidth", { value: width, configurable: true });
}

/** `.aj-panel-host > .aj-panel-host-body`, as `ChatPanel` renders it on a wide screen. */
function mountHost() {
  const host = document.createElement("div");
  host.className = "aj-root aj-panel-host";
  host.getBoundingClientRect = () =>
    ({ left: 240, right: viewportWidth, top: 56, bottom: 900 }) as DOMRect;
  const body = document.createElement("div");
  body.className = "aj-panel-host-body";
  host.appendChild(body);
  document.body.appendChild(host);
  return { host, body };
}

/** The panel: the host's last child, there only while the panel is open. */
function openPanel(host: HTMLElement, width = 420, { floating = true } = {}) {
  const panel = document.createElement("div");
  panel.className = floating ? "aj-panel-chat aj-float" : "aj-panel-chat";
  if (floating) {
    panel.style.position = "fixed";
    panel.style.right = `${FLOAT_GAP}px`;
  }
  setLayoutWidth(panel, width);
  host.appendChild(panel);
  return panel;
}

function published() {
  const style = document.documentElement.style;
  return {
    room: style.getPropertyValue(AJ_PANEL_ROOM_VAR),
    inset: style.getPropertyValue(AJ_PANEL_INSET_VAR),
    layer: style.getPropertyValue(AJ_PANEL_LAYER_VAR),
    storeRoom: useAjPanelInsetStore.getState().room,
    storeInset: useAjPanelInsetStore.getState().inset,
  };
}

const ABOVE = String(AJ_PANEL_LAYER_ABOVE_DIALOGS);
const BELOW = String(AJ_PANEL_LAYER_BELOW_DIALOGS);
/** No panel: nothing is left free, and nothing floats above a dialog. */
const NO_PANEL = { room: "0px", inset: "0px", layer: BELOW, storeRoom: 0, storeInset: 0 };

beforeEach(() => {
  viewportWidth = VIEWPORT_WIDTH;
  resizeCallbacks = [];
  observedByResize = [];
  Object.defineProperty(document.documentElement, "clientWidth", {
    get: () => viewportWidth,
    configurable: true,
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private callback: () => void) {
        resizeCallbacks.push(callback);
      }
      observe(el: Element) {
        observedByResize.push(el);
      }
      unobserve(el: Element) {
        observedByResize = observedByResize.filter((e) => e !== el);
      }
      disconnect() {
        resizeCallbacks = resizeCallbacks.filter((c) => c !== this.callback);
      }
    },
  );
  useAjPanelInsetStore.setState({ room: 0, inset: 0, dialogsBesidePanel: 0 });
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("resolveAjPanelInset", () => {
  it("is the width from the panel's left edge to the right edge of the viewport", () => {
    expect(resolveAjPanelInset(1020, 1440)).toBe(420);
  });

  it("is 0 when the panel leaves less room than a dialog needs", () => {
    expect(resolveAjPanelInset(MIN_DIALOG_AREA_PX, 1072)).toBe(720);
    expect(resolveAjPanelInset(MIN_DIALOG_AREA_PX - 1, 1071)).toBe(0);
  });

  it("is 0 when the panel has no width", () => {
    expect(resolveAjPanelInset(1440, 1440)).toBe(0);
  });
});

describe("<AjPanelInset /> — measuring the floating panel", () => {
  it("publishes the room the panel takes, its gap to the window's edge included, and floats it above dialogs", () => {
    const { host, body } = mountHost();
    const panel = openPanel(host);
    render(<AjPanelInset />, { container: body });

    // 420 wide, 12 from the edge: the dashboard and dialogs both leave 432.
    expect(published()).toEqual({
      room: "432px",
      inset: "432px",
      layer: ABOVE,
      storeRoom: 432,
      storeInset: 432,
    });
    expect(observedByResize).toEqual([panel]);
  });

  it("publishes 0px while the panel is closed", () => {
    const { body } = mountHost();
    render(<AjPanelInset />, { container: body });

    expect(published()).toEqual(NO_PANEL);
  });

  it("follows the panel as it is opened and closed", async () => {
    const { host, body } = mountHost();
    render(<AjPanelInset />, { container: body });

    const panel = openPanel(host, 480);
    await waitFor(() => expect(published().room).toBe("492px"));
    expect(published().storeInset).toBe(492);

    panel.remove();
    await waitFor(() => expect(published().room).toBe("0px"));
    expect(published()).toEqual(NO_PANEL);
    expect(observedByResize).toEqual([]);
  });

  it("gives the room back as soon as the panel starts to float out, before it is removed", async () => {
    const { host, body } = mountHost();
    const panel = openPanel(host);
    render(<AjPanelInset />, { container: body });
    expect(published().room).toBe("432px");

    panel.classList.add(AJ_FLOAT_LEAVING_CLASS);

    // The dashboard closes up while the card goes, not after.
    await waitFor(() => expect(published()).toEqual(NO_PANEL));
    expect(host.contains(panel)).toBe(true);

    // Reopened before it was gone: it takes its room again.
    panel.classList.remove(AJ_FLOAT_LEAVING_CLASS);
    await waitFor(() => expect(published().room).toBe("432px"));
  });

  it("follows the panel as the user drags it wider", () => {
    const { host, body } = mountHost();
    const panel = openPanel(host);
    render(<AjPanelInset />, { container: body });

    setLayoutWidth(panel, 600);
    act(() => resizeCallbacks.forEach((fire) => fire()));

    expect(published()).toMatchObject({ room: "612px", inset: "612px", storeRoom: 612 });
  });

  it("in a window too narrow for a dialog beside it, the panel keeps its room but drops below dialogs", () => {
    const { host, body } = mountHost();
    openPanel(host);
    render(<AjPanelInset />, { container: body });

    viewportWidth = 432 + MIN_DIALOG_AREA_PX - 1;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    // Dialogs cover the panel there, as any modal would: it must not float over them.
    expect(published()).toEqual({
      room: "432px",
      inset: "0px",
      layer: BELOW,
      storeRoom: 432,
      storeInset: 0,
    });

    viewportWidth = 432 + MIN_DIALOG_AREA_PX;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(published()).toMatchObject({ inset: "432px", layer: ABOVE });
  });

  it("measures a panel that is in the page's flow from the host's right edge", () => {
    // Without `.aj-float` the panel is the host's last column, flush with it.
    const { host, body } = mountHost();
    openPanel(host, 420, { floating: false });
    render(<AjPanelInset />, { container: body });

    expect(published()).toMatchObject({ room: "420px", inset: "420px" });
  });

  it("publishes 0px on a small screen, where the panel is a sheet and there is no host", () => {
    // `ChatPanel` renders its children bare there; a sheet is not `.aj-panel-chat`.
    const sheet = document.createElement("div");
    sheet.className = "aj-sheet-content";
    document.body.appendChild(sheet);
    render(<AjPanelInset />);

    expect(published()).toEqual(NO_PANEL);
  });

  it("ignores a panel that is not the one it was rendered beside", () => {
    const { body } = mountHost();
    const elsewhere = document.createElement("div");
    elsewhere.className = "aj-panel-chat aj-float";
    setLayoutWidth(elsewhere, 420);
    document.body.appendChild(elsewhere);
    render(<AjPanelInset />, { container: body });

    expect(published().room).toBe("0px");
  });

  it("removes the variables and resets the store when the dashboard unmounts", () => {
    const { host, body } = mountHost();
    openPanel(host);
    const { unmount } = render(<AjPanelInset />, { container: body });
    expect(published().storeRoom).toBe(432);

    unmount();

    expect(published()).toEqual({ room: "", inset: "", layer: "", storeRoom: 0, storeInset: 0 });
    expect(resizeCallbacks).toEqual([]);
  });

  it("renders nothing visible", () => {
    const { body } = mountHost();
    render(<AjPanelInset />, { container: body });

    expect(body.querySelector('[data-slot="aj-panel-inset"]')).not.toBeVisible();
  });
});

describe("what dialogs and the layout read", () => {
  it("dialogs stay beside the panel only while the inset is above 0", () => {
    const { result } = renderHook(() => useDialogsStayBesideAjPanel());
    expect(result.current).toBe(false);

    act(() => useAjPanelInsetStore.setState({ room: 432, inset: 432 }));
    expect(result.current).toBe(true);

    act(() => useAjPanelInsetStore.setState({ room: 0, inset: 0 }));
    expect(result.current).toBe(false);
  });

  it("the page is covered while a dialog is open beside the panel, and not after the last one closes", () => {
    act(() => useAjPanelInsetStore.setState({ room: 432, inset: 432 }));
    const { result } = renderHook(() => useDialogCoversPage());
    expect(result.current).toBe(false);

    let closeFirst = () => {};
    let closeSecond = () => {};
    act(() => {
      closeFirst = dialogOpenedBesideAjPanel();
      closeSecond = dialogOpenedBesideAjPanel();
    });
    expect(result.current).toBe(true);

    act(() => closeFirst());
    // Calling it twice must not count the same dialog out twice.
    act(() => closeFirst());
    expect(result.current).toBe(true);

    act(() => closeSecond());
    expect(result.current).toBe(false);
    expect(useAjPanelInsetStore.getState().dialogsBesidePanel).toBe(0);
  });

  it("the page is not covered by a dialog that is open while the panel is not docked", () => {
    const { result } = renderHook(() => useDialogCoversPage());
    act(() => {
      dialogOpenedBesideAjPanel();
    });
    expect(result.current).toBe(false);
  });

  it("isInAjPanel tells the panel's elements from the rest of the page", () => {
    const { host, body } = mountHost();
    const panel = openPanel(host);
    const composer = document.createElement("textarea");
    panel.appendChild(composer);

    expect(isInAjPanel(composer)).toBe(true);
    expect(isInAjPanel(panel)).toBe(true);
    expect(isInAjPanel(body)).toBe(false);
    expect(isInAjPanel(document)).toBe(false);
    expect(isInAjPanel(null)).toBe(false);
  });
});
