import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, renderHook, waitFor } from "@testing-library/react";

import { AjPanelInset } from "@/components/chat/aj-panel-inset";
import {
  AJ_PANEL_INSET_VAR,
  AJ_PANEL_TOP_VAR,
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
// the viewport's width, the host's box (it starts under the 56px top bar and
// ends at the right edge) and the panel's layout width.

const VIEWPORT_WIDTH = 1440;
const TOP_BAR_HEIGHT = 56;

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
    ({ left: 240, right: viewportWidth, top: TOP_BAR_HEIGHT, bottom: 900 }) as DOMRect;
  const body = document.createElement("div");
  body.className = "aj-panel-host-body";
  host.appendChild(body);
  document.body.appendChild(host);
  return { host, body };
}

/** The docked panel: the host's last child, there only while the panel is open. */
function openPanel(host: HTMLElement, width = 420) {
  const panel = document.createElement("div");
  panel.className = "aj-panel-chat";
  setLayoutWidth(panel, width);
  host.appendChild(panel);
  return panel;
}

function published() {
  const style = document.documentElement.style;
  return {
    inset: style.getPropertyValue(AJ_PANEL_INSET_VAR),
    top: style.getPropertyValue(AJ_PANEL_TOP_VAR),
    store: useAjPanelInsetStore.getState().inset,
    storeTop: useAjPanelInsetStore.getState().top,
  };
}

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
  useAjPanelInsetStore.setState({ inset: 0, top: 0, dialogsBesidePanel: 0 });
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

describe("<AjPanelInset /> — measuring the docked panel", () => {
  it("publishes the open panel's width and top edge, as CSS variables and in the store", () => {
    const { host, body } = mountHost();
    const panel = openPanel(host);
    render(<AjPanelInset />, { container: body });

    expect(published()).toEqual({ inset: "420px", top: "56px", store: 420, storeTop: 56 });
    expect(observedByResize).toEqual([panel]);
  });

  it("publishes 0px while the panel is closed", () => {
    const { body } = mountHost();
    render(<AjPanelInset />, { container: body });

    expect(published()).toEqual({ inset: "0px", top: "0px", store: 0, storeTop: 0 });
  });

  it("follows the panel as it is opened and closed", async () => {
    const { host, body } = mountHost();
    render(<AjPanelInset />, { container: body });

    const panel = openPanel(host, 480);
    await waitFor(() => expect(published().inset).toBe("480px"));
    expect(published().store).toBe(480);

    panel.remove();
    await waitFor(() => expect(published().inset).toBe("0px"));
    expect(published()).toEqual({ inset: "0px", top: "0px", store: 0, storeTop: 0 });
    expect(observedByResize).toEqual([]);
  });

  it("follows the panel as the user drags it wider", () => {
    const { host, body } = mountHost();
    const panel = openPanel(host);
    render(<AjPanelInset />, { container: body });

    setLayoutWidth(panel, 600);
    act(() => resizeCallbacks.forEach((fire) => fire()));

    expect(published()).toEqual({ inset: "600px", top: "56px", store: 600, storeTop: 56 });
  });

  it("stops making room when the window gets too narrow, and starts again when it widens", () => {
    const { host, body } = mountHost();
    openPanel(host);
    render(<AjPanelInset />, { container: body });

    viewportWidth = 420 + MIN_DIALOG_AREA_PX - 1;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(published()).toEqual({ inset: "0px", top: "0px", store: 0, storeTop: 0 });

    viewportWidth = 420 + MIN_DIALOG_AREA_PX;
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    expect(published().inset).toBe("420px");
  });

  it("publishes 0px on a small screen, where the panel is a sheet and there is no host", () => {
    // `ChatPanel` renders its children bare there; a sheet is not `.aj-panel-chat`.
    const sheet = document.createElement("div");
    sheet.className = "aj-sheet-content";
    document.body.appendChild(sheet);
    render(<AjPanelInset />);

    expect(published()).toEqual({ inset: "0px", top: "0px", store: 0, storeTop: 0 });
  });

  it("ignores a panel that is not the one it was rendered beside", () => {
    const { body } = mountHost();
    const elsewhere = document.createElement("div");
    elsewhere.className = "aj-panel-chat";
    setLayoutWidth(elsewhere, 420);
    document.body.appendChild(elsewhere);
    render(<AjPanelInset />, { container: body });

    expect(published().inset).toBe("0px");
  });

  it("removes the variables and resets the store when the dashboard unmounts", () => {
    const { host, body } = mountHost();
    openPanel(host);
    const { unmount } = render(<AjPanelInset />, { container: body });
    expect(published().store).toBe(420);

    unmount();

    expect(published()).toEqual({ inset: "", top: "", store: 0, storeTop: 0 });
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

    act(() => useAjPanelInsetStore.setState({ inset: 420, top: 56 }));
    expect(result.current).toBe(true);

    act(() => useAjPanelInsetStore.setState({ inset: 0, top: 0 }));
    expect(result.current).toBe(false);
  });

  it("the page is covered while a dialog is open beside the panel, and not after the last one closes", () => {
    act(() => useAjPanelInsetStore.setState({ inset: 420, top: 56 }));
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
