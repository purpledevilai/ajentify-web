import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/app/phone-numbers",
}));
vi.mock("@/lib/auth/use-require-auth", () => ({
  useRequireAuth: () => ({
    bootstrapped: true,
    user: { organizations: [{ id: "o1", name: "Acme" }] },
  }),
}));
vi.mock("@/components/blocks/sidebar-nav", () => ({
  SidebarNav: () => <aside data-testid="sidebar" />,
}));
vi.mock("@/components/blocks/top-bar", () => ({
  TopBar: () => <header data-testid="top-bar" />,
}));
// The docked panel as `ChatPanel` renders it on a wide screen, open.
vi.mock("@/components/chat/aj-chat-shell", () => ({
  AjChatProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AjChatPanel: ({ children }: { children: React.ReactNode }) => (
    <div className="aj-root aj-panel-host">
      <div className="aj-panel-host-body">{children}</div>
      <div className="aj-panel-chat" data-testid="aj-panel">
        <textarea aria-label="Ask Aj" />
      </div>
    </div>
  ),
}));

import { dialogOpenedBesideAjPanel, useAjPanelInsetStore } from "@/lib/aj/panel-inset";
import DashboardLayout from "../layout";

/** The nearest element, itself included, that makes `el` inert. */
const inertAncestor = (el: HTMLElement) => el.closest("[inert]");

beforeEach(() => {
  useAjPanelInsetStore.setState({ room: 0, inset: 0, dialogsBesidePanel: 0 });
});

describe("DashboardLayout — what a dialog beside the Aj panel covers", () => {
  it("measures the panel from inside it, next to the page", () => {
    render(
      <DashboardLayout>
        <p>page</p>
      </DashboardLayout>,
    );

    const anchor = document.querySelector('[data-slot="aj-panel-inset"]');
    expect(anchor?.parentElement).toHaveClass("aj-panel-host-body");
    expect(anchor?.nextElementSibling).toBe(screen.getByRole("main"));
  });

  it("leaves everything usable while no dialog is open beside the panel", () => {
    render(
      <DashboardLayout>
        <p>page</p>
      </DashboardLayout>,
    );
    expect(document.querySelector("[inert]")).toBeNull();

    // Docked, no dialog.
    act(() => useAjPanelInsetStore.setState({ room: 432, inset: 432 }));
    expect(document.querySelector("[inert]")).toBeNull();
  });

  it("makes the sidebar, the top bar and the page inert while one is open, and never the panel", () => {
    render(
      <DashboardLayout>
        <p>page</p>
      </DashboardLayout>,
    );
    act(() => useAjPanelInsetStore.setState({ room: 432, inset: 432 }));

    let closed = () => {};
    act(() => {
      closed = dialogOpenedBesideAjPanel();
    });

    expect(inertAncestor(screen.getByTestId("sidebar"))).not.toBeNull();
    expect(inertAncestor(screen.getByTestId("top-bar"))).not.toBeNull();
    expect(screen.getByRole("main", { hidden: true })).toHaveAttribute("inert");
    expect(inertAncestor(screen.getByTestId("aj-panel"))).toBeNull();
    expect(inertAncestor(screen.getByLabelText("Ask Aj"))).toBeNull();

    act(() => closed());
    expect(document.querySelector("[inert]")).toBeNull();
  });

  it("moves over for the floating panel: the whole dashboard is padded by the room the panel takes", () => {
    render(
      <DashboardLayout>
        <p>page</p>
      </DashboardLayout>,
    );

    // Sidebar, top bar and page all sit inside the padded box, so none of
    // them ends up under the panel.
    const root = screen.getByTestId("sidebar").closest<HTMLElement>(".h-screen")!;
    expect(root.style.paddingRight).toBe("var(--aj-panel-room, 0px)");
    expect(root).toContainElement(screen.getByTestId("top-bar"));
    expect(root).toContainElement(screen.getByRole("main"));
  });

  it("leaves the page alone for a dialog that opens while the panel is not docked", () => {
    render(
      <DashboardLayout>
        <p>page</p>
      </DashboardLayout>,
    );

    act(() => {
      dialogOpenedBesideAjPanel();
    });

    expect(document.querySelector("[inert]")).toBeNull();
  });
});
