import type { ApiAgent } from "@/types/api";

/**
 * Pure checks on Twilio values, shared by the phone number dialog and by Aj's
 * phone number tools.
 */

/** Twilio account sids are `AC` + 32 hex chars. */
const ACCOUNT_SID_RE = /^AC[0-9a-fA-F]{32}$/;
export function isTwilioAccountSid(value: string): boolean {
  return ACCOUNT_SID_RE.test(value.trim());
}

/**
 * A Twilio auth token is 32 hex chars. Used to keep one out of the places a
 * secret must never travel (an argument of one of Aj's tools), not to
 * validate a token the user types.
 */
const AUTH_TOKEN_SHAPE_RE = /^[0-9a-fA-F]{32}$/;
export function looksLikeTwilioAuthToken(value: string): boolean {
  return AUTH_TOKEN_SHAPE_RE.test(value.trim());
}

/** Agents whose model is realtime — the only ones that can answer a call. */
export function realtimeAgents(
  agents: ApiAgent[],
  models: { model: string; is_realtime?: boolean }[]
): ApiAgent[] {
  const realtime = new Set(models.filter((m) => m.is_realtime).map((m) => m.model));
  return agents.filter((a) => !!a.model_id && realtime.has(a.model_id));
}
