"use client";

import { useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import { SidebarNav } from "@/components/blocks/sidebar-nav";
import { TopBar } from "@/components/blocks/top-bar";
import { Skeleton } from "@/components/ui/skeleton";
import { useRequireAuth } from "@/lib/auth/use-require-auth";
import { AjChatProvider, AjChatPanel } from "@/components/chat/aj-chat-shell";
import { AjPanelInset } from "@/components/chat/aj-panel-inset";
import { AJ_PANEL_ROOM_VAR, useDialogCoversPage } from "@/lib/aj/panel-inset";
import { cn } from "@/lib/utils";

/**
 * Routes that fill the main column edge-to-edge and manage their own
 * scrolling (no padding, no outer scrollbar). Everything else gets the
 * default padded, scrollable `<main>`.
 */
const FULL_BLEED_PREFIXES = ["/app/chat"];

function isFullBleed(pathname: string) {
  return FULL_BLEED_PREFIXES.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { bootstrapped, user } = useRequireAuth();
  const dialogCoversPage = useDialogCoversPage();

  // Gate: dashboard requires at least one organization.
  useEffect(() => {
    if (bootstrapped && user) {
      const hasOrgs = (user.organizations?.length ?? 0) > 0;
      if (!hasOrgs && pathname.startsWith("/app")) {
        router.replace("/create-organization");
      }
    }
  }, [bootstrapped, user, pathname, router]);

  if (!bootstrapped) {
    return (
      <div className="flex min-h-screen">
        <aside className="bg-sidebar border-sidebar-border hidden w-60 space-y-3 border-r p-4 md:block">
          <Skeleton className="h-8 w-24" />
          <Skeleton className="h-6 w-full" />
          <Skeleton className="h-6 w-full" />
        </aside>
        <main className="flex-1 space-y-4 p-4 md:p-8">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-32 w-full" />
        </main>
      </div>
    );
  }
  if (!user) return null; // mid-redirect to /login

  return (
    // Lock the dashboard to exact viewport height (h-screen + overflow-hidden
    // on the column) so the inline ChatPanel — which stretches to fill its
    // parent — always fits between the TopBar and the bottom of the viewport.
    // The dashboard's own scroll is delegated to <main> instead of the body.
    // The `AjentifyProvider` wraps the entire dashboard column so the
    // TopBar's `<AjChatToggle />` and the docked `<AjChatPanel />` share
    // the same chat state via `useChatPanel()`.
    // Aj floats at the right edge of the window and the dashboard moves over
    // for it. A dialog that opens meanwhile stays beside the panel
    // (`ui/dialog.tsx`), and the user can go back and forth between the two.
    // Everything its backdrop covers is `inert` meanwhile, so the keyboard
    // cannot leave the panel for the page underneath: the sidebar and the top
    // bar through `contents` wrappers, which add no box to the layout.
    <AjChatProvider>
      <div
        className="flex h-screen overflow-hidden transition-[padding] duration-200 ease-out motion-reduce:transition-none"
        // Room for Aj, which floats at the right edge of the window.
        style={{ paddingRight: `var(${AJ_PANEL_ROOM_VAR}, 0px)` }}
      >
        <div className="contents" inert={dialogCoversPage}>
          <SidebarNav className="hidden md:flex" />
        </div>
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="contents" inert={dialogCoversPage}>
            <TopBar />
          </div>
          <AjChatPanel>
            <AjPanelInset />
            <main
              inert={dialogCoversPage}
              className={cn(
                "flex-1",
                isFullBleed(pathname)
                  ? "flex min-h-0 flex-col overflow-hidden"
                  : "overflow-y-auto p-4 md:p-6"
              )}
            >
              {children}
            </main>
          </AjChatPanel>
        </div>
      </div>
    </AjChatProvider>
  );
}
