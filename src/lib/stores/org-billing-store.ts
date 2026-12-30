import { create } from "zustand";
import { orgApi } from "@/lib/api/organization";
import { registerStore } from "./registry";
import { useOrgStore } from "./org-store";
import type { ApiBilling, ApiOrganization } from "@/types/api";

/**
 * How old the billing block may be before `ensureFresh()` asks again. The
 * backend rolls usage into `total_usage` about once a minute, so asking more
 * often than that shows nothing new.
 */
export const ORG_BILLING_MAX_AGE_MS = 60_000;

interface OrgBillingState {
  /** The organization `billing` belongs to. */
  orgId: string | null;
  /** `null` until loaded, and for a legacy organization without billing. */
  billing: ApiBilling | null;
  loaded: boolean;
  loading: boolean;
  error: string | null;
  /** `Date.now()` of the last answer, whoever fetched it. */
  fetchedAt: number | null;
  /** Load the active organization's billing unless it was read under `maxAgeMs` ago. */
  ensureFresh: (maxAgeMs?: number) => Promise<void>;
  refresh: () => Promise<void>;
  /** Take billing from an organization another caller has just fetched. */
  reflect: (org: ApiOrganization) => void;
  reset: () => void;
}

// Single-flight, plus a generation token so a reset() (org switch / logout)
// discards an answer that was still in flight for the previous organization.
let inflight: Promise<void> | null = null;
let generation = 0;

/**
 * The active organization's billing block (balance = `total_transactions` −
 * `total_usage`), kept for the parts of the dashboard shell that show the
 * balance on every page. The lists use `createListStore`; this is one object
 * per organization, so it is written by hand.
 */
export const useOrgBillingStore = create<OrgBillingState>((set, get) => ({
  orgId: null,
  billing: null,
  loaded: false,
  loading: false,
  error: null,
  fetchedAt: null,

  async ensureFresh(maxAgeMs = ORG_BILLING_MAX_AGE_MS) {
    const { loaded, fetchedAt, orgId } = get();
    const activeOrgId = useOrgStore.getState().activeOrgId;
    if (
      loaded &&
      orgId === activeOrgId &&
      fetchedAt !== null &&
      Date.now() - fetchedAt < maxAgeMs
    ) {
      return;
    }
    return get().refresh();
  },

  async refresh() {
    if (inflight) return inflight;
    const orgId = useOrgStore.getState().activeOrgId;
    if (!orgId) return;
    const myGen = generation;
    set({ loading: true, error: null });
    const run = async () => {
      try {
        const org = await orgApi.get(orgId);
        if (myGen === generation) get().reflect(org);
      } catch (e) {
        if (myGen === generation) {
          set({
            loading: false,
            error: e instanceof Error ? e.message : "Unknown error",
          });
        }
        throw e;
      } finally {
        if (inflight === p) inflight = null;
      }
    };
    const p = run();
    inflight = p;
    return p;
  },

  reflect(org) {
    // An answer for an organization the user has since switched away from.
    if (org.org_id !== useOrgStore.getState().activeOrgId) return;
    set({
      orgId: org.org_id,
      billing: org.billing ?? null,
      loaded: true,
      loading: false,
      error: null,
      fetchedAt: Date.now(),
    });
  },

  reset() {
    generation++;
    inflight = null;
    set({
      orgId: null,
      billing: null,
      loaded: false,
      loading: false,
      error: null,
      fetchedAt: null,
    });
  },
}));

registerStore({ reset: () => useOrgBillingStore.getState().reset() });
