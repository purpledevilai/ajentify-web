import { useState } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import { useAjPanelInsetStore } from "@/lib/aj/panel-inset";
import { ConfirmDialog } from "@/components/blocks/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../dialog";

// Dialogs beside the docked Aj panel. What jsdom can show is the behaviour:
// which mode Base UI is put in, what closes a dialog and what does not, and
// which classes place it. Where the classes put things on screen is checked in
// a browser.

/** The Aj panel is docked and 420px wide, under a 56px top bar. */
function dockPanel() {
  act(() => useAjPanelInsetStore.setState({ inset: 420, top: 56 }));
}

function closePanel() {
  act(() => useAjPanelInsetStore.setState({ inset: 0, top: 0 }));
}

/** A stand-in for the panel `ChatPanel` renders: the element dialogs look for. */
function mountPanel() {
  const panel = document.createElement("div");
  panel.className = "aj-panel-chat";
  const message = document.createElement("p");
  message.textContent = "Paste the token into the dialog.";
  const composer = document.createElement("textarea");
  panel.append(message, composer);
  document.body.appendChild(panel);
  return { panel, message, composer };
}

type OpenChange = NonNullable<React.ComponentProps<typeof Dialog>["onOpenChange"]>;

/** A controlled dialog, as every caller in the app writes it. */
function Harness({
  onOpenChange,
  modal,
  children,
}: {
  onOpenChange?: OpenChange;
  modal?: React.ComponentProps<typeof Dialog>["modal"];
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <Dialog
      open={open}
      modal={modal}
      onOpenChange={(next, details) => {
        onOpenChange?.(next, details);
        setOpen(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Connect a number</DialogTitle>
          <DialogDescription>Type the auth token.</DialogDescription>
        </DialogHeader>
        <input aria-label="Auth token" />
        {children}
      </DialogContent>
    </Dialog>
  );
}

// `hidden`: while a dialog is open inside it, the outer one is hidden from
// assistive technology, and still there.
const dialog = () => screen.queryByRole("dialog", { name: "Connect a number", hidden: true });
const overlays = () => Array.from(document.querySelectorAll('[data-slot="dialog-overlay"]'));
const area = () => document.querySelector('[data-slot="dialog-area"]') as HTMLElement;

/**
 * Base UI's own backdrop of a modal dialog: invisible, as wide as the
 * viewport, and what makes everything outside the dialog unclickable. It is
 * there exactly when the dialog is modal in the full sense.
 */
const viewportWideBackdrop = () =>
  document.querySelector('[data-base-ui-portal] > [role="presentation"]:not([data-slot])');

async function expectClosed() {
  await waitFor(() => expect(dialog()).toBeNull());
}

beforeEach(() => {
  useAjPanelInsetStore.setState({ inset: 0, top: 0, dialogsBesidePanel: 0 });
});

afterEach(() => {
  document.querySelectorAll(".aj-panel-chat").forEach((el) => el.remove());
});

describe("Dialog — the Aj panel is not docked", () => {
  it("is modal and placed in the viewport, as before", () => {
    render(<Harness />);

    expect(dialog()).toBeInTheDocument();
    expect(viewportWideBackdrop()).not.toBeNull();
    expect(overlays()).toHaveLength(1);
    expect(overlays()[0]).not.toHaveClass("clip-beside-aj-panel");
    // No box of its own: the popup is placed in the viewport.
    expect(area().className).toBe("contents");
    expect(screen.getByRole("dialog")).not.toHaveClass("pointer-events-auto");
  });

  it("closes on a backdrop click and on Escape", async () => {
    const onOpenChange = vi.fn();
    const { unmount } = render(<Harness onOpenChange={onOpenChange} />);
    fireEvent.click(overlays()[0]);
    await expectClosed();
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.objectContaining({ reason: "outside-press" }));
    unmount();

    render(<Harness onOpenChange={onOpenChange} />);
    fireEvent.keyDown(screen.getByLabelText("Auth token"), { key: "Escape" });
    await expectClosed();
    expect(onOpenChange).toHaveBeenLastCalledWith(false, expect.objectContaining({ reason: "escape-key" }));
  });

  it("does not report a dialog beside the panel", () => {
    vi.useFakeTimers();
    try {
      render(<Harness />);
      act(() => {
        vi.runAllTimers();
      });
      expect(useAjPanelInsetStore.getState().dialogsBesidePanel).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Dialog — the Aj panel is docked", () => {
  it("leaves the panel free: no viewport-wide backdrop, the visible one cut out, the popup placed left of the panel", () => {
    dockPanel();
    render(<Harness />);

    expect(dialog()).toBeInTheDocument();
    expect(viewportWideBackdrop()).toBeNull();
    expect(overlays()[0]).toHaveClass("clip-beside-aj-panel");
    expect(area()).toHaveClass("fixed", "left-4", "contain-layout", "pointer-events-none");
    expect(area().className).toContain("right-[calc(var(--aj-panel-inset,0px)+1rem)]");
    expect(screen.getByRole("dialog")).toHaveClass("pointer-events-auto");
  });

  it("changes with the panel while it is open", () => {
    render(<Harness />);
    expect(viewportWideBackdrop()).not.toBeNull();

    dockPanel();
    expect(viewportWideBackdrop()).toBeNull();
    expect(overlays()[0]).toHaveClass("clip-beside-aj-panel");
    expect(area()).toHaveClass("fixed");

    closePanel();
    expect(viewportWideBackdrop()).not.toBeNull();
    expect(overlays()[0]).not.toHaveClass("clip-beside-aj-panel");
    expect(area().className).toBe("contents");
    expect(dialog()).toBeInTheDocument();
  });

  it("still closes on a click on its backdrop", async () => {
    dockPanel();
    const onOpenChange = vi.fn();
    render(<Harness onOpenChange={onOpenChange} />);

    fireEvent.click(overlays()[0]);

    await expectClosed();
    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.objectContaining({ reason: "outside-press" }));
  });

  it("still closes on Escape typed in the dialog, and on its close button", async () => {
    dockPanel();
    const onOpenChange = vi.fn();
    const { unmount } = render(<Harness onOpenChange={onOpenChange} />);
    fireEvent.keyDown(screen.getByLabelText("Auth token"), { key: "Escape" });
    await expectClosed();
    expect(onOpenChange).toHaveBeenLastCalledWith(false, expect.objectContaining({ reason: "escape-key" }));
    unmount();

    render(<Harness onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await expectClosed();
    expect(onOpenChange).toHaveBeenLastCalledWith(false, expect.objectContaining({ reason: "close-press" }));
  });

  it("stays open while the user clicks, selects and types in the panel", () => {
    dockPanel();
    const { message, composer } = mountPanel();
    const onOpenChange = vi.fn();
    render(<Harness onOpenChange={onOpenChange} />);

    for (const target of [message, composer]) {
      fireEvent.pointerDown(target, { pointerType: "mouse", button: 0 });
      fireEvent.mouseDown(target, { button: 0 });
      fireEvent.pointerUp(target, { pointerType: "mouse", button: 0 });
      fireEvent.mouseUp(target, { button: 0 });
      fireEvent.click(target, { button: 0 });
    }
    act(() => composer.focus());
    fireEvent.change(composer, { target: { value: "what is an auth token?" } });

    expect(dialog()).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(composer).toHaveFocus();
  });

  it("stays open on Escape typed in the panel", () => {
    dockPanel();
    const { composer } = mountPanel();
    const onOpenChange = vi.fn();
    render(<Harness onOpenChange={onOpenChange} />);

    act(() => composer.focus());
    fireEvent.keyDown(composer, { key: "Escape" });

    expect(dialog()).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("stays open when a selection dragged out of the panel ends over the backdrop", () => {
    // The browser reports that as a click on the nearest common ancestor of
    // the two ends: <body>.
    dockPanel();
    const { message } = mountPanel();
    const onOpenChange = vi.fn();
    render(<Harness onOpenChange={onOpenChange} />);

    fireEvent.pointerDown(message, { pointerType: "mouse", button: 0 });
    fireEvent.mouseDown(message, { button: 0 });
    fireEvent.pointerUp(overlays()[0], { pointerType: "mouse", button: 0 });
    fireEvent.mouseUp(overlays()[0], { button: 0 });
    fireEvent.click(document.body, { button: 0 });

    expect(dialog()).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("reports itself as open beside the panel a moment after it opens, until it closes", async () => {
    dockPanel();
    render(<Harness />);
    // Not at once: the page turns inert on this, and must not before the
    // dialog has taken focus from it.
    expect(useAjPanelInsetStore.getState().dialogsBesidePanel).toBe(0);
    await waitFor(() => expect(useAjPanelInsetStore.getState().dialogsBesidePanel).toBe(1));

    fireEvent.click(overlays()[0]);

    await expectClosed();
    expect(useAjPanelInsetStore.getState().dialogsBesidePanel).toBe(0);
  });

  it("takes focus when the panel is closed from inside it", async () => {
    dockPanel();
    const { panel, composer } = mountPanel();
    render(<Harness />);
    await waitFor(() => expect(screen.getByLabelText("Auth token")).toHaveFocus());

    act(() => composer.focus());
    // The panel's own close button: the panel leaves the page and focus with it.
    panel.remove();
    expect(document.body).toHaveFocus();
    closePanel();

    expect(screen.getByRole("dialog")).toHaveFocus();
  });
});

describe("Dialog — a caller sets `modal` itself", () => {
  it("keeps the caller's value and the dialog it always had, docked panel or not", () => {
    dockPanel();
    render(<Harness modal />);

    expect(viewportWideBackdrop()).not.toBeNull();
    expect(overlays()[0]).not.toHaveClass("clip-beside-aj-panel");
    expect(area().className).toBe("contents");
  });

  it("does not hold back a close the caller's own mode allows", async () => {
    // `modal={false}` is Base UI's dialog that any press outside dismisses.
    dockPanel();
    const { composer } = mountPanel();
    const onOpenChange = vi.fn();
    render(<Harness modal={false} onOpenChange={onOpenChange} />);
    expect(viewportWideBackdrop()).toBeNull();

    fireEvent.click(composer, { button: 0 });

    await expectClosed();
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.objectContaining({ reason: "outside-press" }));
  });
});

describe("Dialog — a dialog that refuses to close", () => {
  function Deleting({ loading }: { loading: boolean }) {
    const [open, setOpen] = useState(true);
    return (
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Delete the number?"
        loading={loading}
        onConfirm={() => {}}
      />
    );
  }
  const confirm = () => screen.queryByRole("dialog", { name: "Delete the number?" });

  it.each([
    ["with the panel closed", false],
    ["beside the docked panel", true],
  ])("%s: stays open on Escape and on a backdrop click while it is busy", (_, docked) => {
    if (docked) dockPanel();
    render(<Deleting loading />);

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(overlays()[0]);

    expect(confirm()).toBeInTheDocument();
  });

  it("beside the docked panel: closes on Cancel once it is not busy", async () => {
    dockPanel();
    render(<Deleting loading={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(confirm()).toBeNull());
  });
});

describe("Dialog — a dialog inside a dialog", () => {
  function Nested({ onOuterChange }: { onOuterChange: OpenChange }) {
    const [confirming, setConfirming] = useState(true);
    return (
      <Harness onOpenChange={onOuterChange}>
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          title="Replace the token?"
          onConfirm={() => {}}
        />
      </Harness>
    );
  }
  const inner = () => screen.queryByRole("dialog", { name: "Replace the token?" });

  it("with the panel closed the inner dialog has no backdrop of its own, as before", () => {
    render(<Nested onOuterChange={vi.fn()} />);

    expect(inner()).toBeInTheDocument();
    expect(overlays()).toHaveLength(1);
  });

  it("beside the docked panel the inner dialog gets a clear backdrop, cut out like the outer one", () => {
    dockPanel();
    render(<Nested onOuterChange={vi.fn()} />);

    expect(overlays()).toHaveLength(2);
    const [outerOverlay, innerOverlay] = overlays();
    expect(outerOverlay).toHaveClass("bg-black/10", "clip-beside-aj-panel");
    expect(innerOverlay).toHaveClass("bg-transparent", "clip-beside-aj-panel");
    expect(innerOverlay).not.toHaveClass("bg-black/10");
    expect(viewportWideBackdrop()).toBeNull();
  });

  it("beside the docked panel neither closes while the user works in the panel", () => {
    dockPanel();
    const { composer } = mountPanel();
    const onOuterChange = vi.fn();
    render(<Nested onOuterChange={onOuterChange} />);

    fireEvent.pointerDown(composer, { pointerType: "mouse", button: 0 });
    fireEvent.mouseDown(composer, { button: 0 });
    fireEvent.click(composer, { button: 0 });
    act(() => composer.focus());
    fireEvent.keyDown(composer, { key: "Escape" });

    expect(inner()).toBeInTheDocument();
    expect(dialog()).toBeInTheDocument();
    expect(onOuterChange).not.toHaveBeenCalled();
  });

  it("beside the docked panel a click outside the inner dialog closes it and leaves the outer one open", async () => {
    dockPanel();
    const onOuterChange = vi.fn();
    render(<Nested onOuterChange={onOuterChange} />);

    fireEvent.click(overlays()[1]);

    await waitFor(() => expect(inner()).toBeNull());
    expect(dialog()).toBeInTheDocument();
    expect(onOuterChange).not.toHaveBeenCalled();
  });
});
