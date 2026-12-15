import { create } from "zustand";
import type { IntegrationAccess } from "@/types/api";

/**
 * Hand-over from one of Aj's organization-wide tools to the page that owns a
 * step only the user can take (a provider's consent screen, a secret to
 * type). The tool records what it already knows and navigates to the page;
 * the page takes the intent and opens its dialog with those values filled in,
 * so the user is left with the one thing that is theirs to do.
 *
 * An intent is consumed once: the page calls `take…()` and gets the value and
 * clears it in the same step, so a later visit to the page does not reopen
 * the dialog. One that no page took in time expires (`AJ_INTENT_MAX_AGE_MS`).
 */

/** Connect a Google or Microsoft account for one product. */
export interface ConnectIntegrationIntent {
  /** Integration type key from `GET /integration-types`, e.g. "gmail". */
  type: string;
  /** The access to tick; limited by the page to what the product offers. */
  access: IntegrationAccess[];
}

/** Register a Twilio number the user owns. Never holds the auth token. */
export interface RegisterPhoneNumberIntent {
  /** E.164, e.g. "+61481613228". */
  phone_number: string;
  friendly_name: string | null;
  /** The agent that should answer; it must be on a realtime model. */
  agent_id: string | null;
  /** The `AC…` account sid. An identifier, not a secret. */
  twilio_account_sid: string | null;
}

/**
 * How long an intent waits for its page. The tool navigates right after
 * recording it, so a page that takes it does so within moments; one that is
 * still there later belongs to a navigation that never landed, and must not
 * open a dialog on some later visit.
 */
export const AJ_INTENT_MAX_AGE_MS = 30_000;

interface AjIntentsState {
  connectIntegration: ConnectIntegrationIntent | null;
  registerPhoneNumber: RegisterPhoneNumberIntent | null;
}

export const useAjIntentsStore = create<AjIntentsState>(() => ({
  connectIntegration: null,
  registerPhoneNumber: null,
}));

/** When each pending intent was recorded. Beside the store: no page renders from it. */
const requestedAt: Partial<Record<keyof AjIntentsState, number>> = {};

function request<K extends keyof AjIntentsState>(key: K, intent: NonNullable<AjIntentsState[K]>) {
  requestedAt[key] = Date.now();
  useAjIntentsStore.setState({ [key]: intent } as Pick<AjIntentsState, K>);
}

/** The pending intent under `key`, cleared; null when there is none or it has expired. */
function take<K extends keyof AjIntentsState>(key: K): AjIntentsState[K] {
  const intent = useAjIntentsStore.getState()[key];
  if (!intent) return null;
  const age = Date.now() - (requestedAt[key] ?? 0);
  delete requestedAt[key];
  useAjIntentsStore.setState({ [key]: null } as Pick<AjIntentsState, K>);
  return age <= AJ_INTENT_MAX_AGE_MS ? intent : null;
}

export const ajIntents = {
  requestConnectIntegration(intent: ConnectIntegrationIntent) {
    request("connectIntegration", intent);
  },
  /** The pending intent, cleared; null when there is none or it has expired. */
  takeConnectIntegration(): ConnectIntegrationIntent | null {
    return take("connectIntegration");
  },
  requestRegisterPhoneNumber(intent: RegisterPhoneNumberIntent) {
    request("registerPhoneNumber", intent);
  },
  /** The pending intent, cleared; null when there is none or it has expired. */
  takeRegisterPhoneNumber(): RegisterPhoneNumberIntent | null {
    return take("registerPhoneNumber");
  },
  reset() {
    delete requestedAt.connectIntegration;
    delete requestedAt.registerPhoneNumber;
    useAjIntentsStore.setState({ connectIntegration: null, registerPhoneNumber: null });
  },
};
