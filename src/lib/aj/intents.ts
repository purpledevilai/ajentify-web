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
 * the dialog.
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

interface AjIntentsState {
  connectIntegration: ConnectIntegrationIntent | null;
  registerPhoneNumber: RegisterPhoneNumberIntent | null;
}

export const useAjIntentsStore = create<AjIntentsState>(() => ({
  connectIntegration: null,
  registerPhoneNumber: null,
}));

export const ajIntents = {
  requestConnectIntegration(intent: ConnectIntegrationIntent) {
    useAjIntentsStore.setState({ connectIntegration: intent });
  },
  /** The pending intent, cleared; null when there is none. */
  takeConnectIntegration(): ConnectIntegrationIntent | null {
    const intent = useAjIntentsStore.getState().connectIntegration;
    if (intent) useAjIntentsStore.setState({ connectIntegration: null });
    return intent;
  },
  requestRegisterPhoneNumber(intent: RegisterPhoneNumberIntent) {
    useAjIntentsStore.setState({ registerPhoneNumber: intent });
  },
  /** The pending intent, cleared; null when there is none. */
  takeRegisterPhoneNumber(): RegisterPhoneNumberIntent | null {
    const intent = useAjIntentsStore.getState().registerPhoneNumber;
    if (intent) useAjIntentsStore.setState({ registerPhoneNumber: null });
    return intent;
  },
  reset() {
    useAjIntentsStore.setState({ connectIntegration: null, registerPhoneNumber: null });
  },
};
