"use client";

import { useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import {
  useAuthStore,
  wireApiClientToAuthStore,
} from "@/lib/stores/auth-store";
import { useOrgStore } from "@/lib/stores/org-store";
import { scheduleBackgroundWarmup } from "@/lib/stores/prefetch";
import { wireBillingHandlers } from "@/lib/api/billing-handlers";

// Module-load side effect: wire the api client to the auth store, and wire
// the global billing gates (402/403) to their toasts, the moment any
// authenticated layout is imported. Both are idempotent.
wireApiClientToAuthStore();
wireBillingHandlers();

/** `pathname` + the current query (`search` with or without the leading `?`). */
export function buildNextTarget(pathname: string, search: string): string {
  if (!search) return pathname;
  return `${pathname}${search.startsWith("?") ? search : `?${search}`}`;
}

/**
 * Mount in any authenticated layout (dashboard, setup). On cold mount,
 * calls /refresh via the HttpOnly cookie to mint an access token, then
 * syncs the user's orgs into orgStore. Once the session is ready it
 * schedules the background warm-up of the list stores for the active org.
 *
 * The warm-up effect is keyed on `(user.id, activeOrgId)` so it runs once
 * per session AND again on every org-switch (orgStore resets every other
 * store on switch, which also cancels a warm-up still under way).
 */
export function useRequireAuth() {
  const router = useRouter();
  const pathname = usePathname();
  const bootstrapping = useAuthStore((s) => s.bootstrapping);
  const bootstrapped = useAuthStore((s) => s.bootstrapped);
  const user = useAuthStore((s) => s.user);
  const bootstrap = useAuthStore((s) => s.bootstrap);
  const syncOrgs = useOrgStore((s) => s.syncFromUser);
  const activeOrgId = useOrgStore((s) => s.activeOrgId);

  useEffect(() => {
    if (!bootstrapped && !bootstrapping) {
      bootstrap().then((ok) => {
        if (!ok) {
          // Carry the query along (deep links like `?add_message=…`). Read
          // from `window.location` rather than `useSearchParams()`: this
          // hook lives in the route-group layouts, and a `useSearchParams`
          // call there would force a Suspense boundary on every page.
          // The redirect only ever runs client-side, inside this callback.
          router.replace(
            `/login?next=${encodeURIComponent(buildNextTarget(pathname, window.location.search))}`
          );
        } else {
          syncOrgs();
        }
      });
    } else if (bootstrapped && user) {
      // user already in store (e.g. from login flow) — ensure orgs synced.
      syncOrgs();
    }
  }, [bootstrapped, bootstrapping, user, bootstrap, router, pathname, syncOrgs]);

  // Background warm-up: the lists the current page did not ask for.
  //
  // Why the page's own requests are out first:
  // 1. The effect waits for `bootstrapped`, and the layouts render their
  //    children only when it is true. So this effect first runs in the very
  //    commit that mounts the page (bootstrap() sets the user and
  //    `bootstrapped` in one update), never in an earlier one.
  // 2. Within a commit React runs the effects of children before those of
  //    their parents. This hook belongs to the layout, the page is below it,
  //    so the page's `ensureLoaded()` calls have been made by the time this
  //    runs. The same holds after an org switch: pages keyed on the org id
  //    re-run their effects in the commit that re-runs this one.
  // 3. That ordering only covers a page that renders in that commit. One
  //    that mounts later (its chunk or a Suspense boundary was not ready, or
  //    the org switch navigates) is covered by the warm-up itself: it starts
  //    after an idle moment, not here, then waits until no list request is
  //    in flight, and never adds one while two are. A late page still gets
  //    its lists at once, because it asks for them itself.
  const userId = user?.id ?? null;
  useEffect(() => {
    if (!bootstrapped || !userId || !activeOrgId) return;
    return scheduleBackgroundWarmup();
  }, [bootstrapped, userId, activeOrgId]);

  return { bootstrapped, bootstrapping, user };
}
