import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AJ_INTENT_MAX_AGE_MS, ajIntents, useAjIntentsStore } from "../intents";

const PHONE = {
  phone_number: "+61400000000",
  friendly_name: "Front desk",
  agent_id: "agent-1",
  twilio_account_sid: null,
};

describe("Aj intents", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    ajIntents.reset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("hands an intent to the page once", () => {
    ajIntents.requestConnectIntegration({ type: "gmail", access: ["read"] });
    expect(ajIntents.takeConnectIntegration()).toEqual({ type: "gmail", access: ["read"] });
    expect(ajIntents.takeConnectIntegration()).toBeNull();
    expect(useAjIntentsStore.getState().connectIntegration).toBeNull();
  });

  it("keeps the two kinds apart", () => {
    ajIntents.requestRegisterPhoneNumber(PHONE);
    expect(ajIntents.takeConnectIntegration()).toBeNull();
    expect(ajIntents.takeRegisterPhoneNumber()).toEqual(PHONE);
  });

  it("still hands over an intent taken just inside the time limit", () => {
    ajIntents.requestRegisterPhoneNumber(PHONE);
    vi.advanceTimersByTime(AJ_INTENT_MAX_AGE_MS);
    expect(ajIntents.takeRegisterPhoneNumber()).toEqual(PHONE);
  });

  it("drops an intent no page took in time, so a later visit opens no dialog", () => {
    ajIntents.requestConnectIntegration({ type: "gmail", access: ["read", "write"] });
    vi.advanceTimersByTime(AJ_INTENT_MAX_AGE_MS + 1);
    expect(ajIntents.takeConnectIntegration()).toBeNull();
    // Cleared, not left to be found again.
    expect(useAjIntentsStore.getState().connectIntegration).toBeNull();
  });

  it("times a second request from when it was made", () => {
    ajIntents.requestConnectIntegration({ type: "gmail", access: ["read"] });
    vi.advanceTimersByTime(AJ_INTENT_MAX_AGE_MS + 1);
    ajIntents.requestConnectIntegration({ type: "outlook", access: ["read"] });
    expect(ajIntents.takeConnectIntegration()).toEqual({ type: "outlook", access: ["read"] });
  });
});
