import type { ToolHandlers } from "@ajentify/chat";

import { ajIntents } from "@/lib/aj/intents";
import {
  apiFailure,
  fail,
  stringArg,
  waitingForUser,
  type AjToolDeps,
  type AjToolFailure,
  type AjToolWaiting,
} from "@/lib/aj/tool-result";
import { ACCESS_LABELS, ACCESS_ORDER, orderedAccess, providerLabel } from "@/lib/integrations/display";
import { useIntegrationTypesStore } from "@/lib/stores/integrations-store";
import { useOrgStore } from "@/lib/stores/org-store";
import type { ApiIntegrationType, IntegrationAccess } from "@/types/api";

/**
 * Aj's organization-wide tool for integrations. Connecting one ends at the
 * provider's consent screen, which only the user can pass, so the tool does
 * everything before it: it checks the product and the access, hands them to
 * the Integrations page and goes there. The page opens its connect dialog
 * with both filled in.
 */

export const INTEGRATIONS_PATH = "/app/integrations";

export interface ConnectIntegrationArgs {
  /** Integration type key from `GET /integration-types`, e.g. "gmail". */
  type?: string | null;
  /** "read" and/or "write". Absent, null or empty: everything the product offers. */
  access?: string[] | null;
}

export type ConnectIntegrationResult =
  | AjToolWaiting<{
      type: string;
      label: string;
      provider: string;
      /** The access ticked in the dialog. The user can still change it there. */
      access: IntegrationAccess[];
      /** The page whose dialog is open. */
      page: string;
    }>
  | AjToolFailure;

export type IntegrationTools = {
  connect_integration: { args: ConnectIntegrationArgs; result: ConnectIntegrationResult };
};

/** A product and access that passed the checks. */
export interface ConnectIntegrationChoice {
  ok: true;
  /** null when no product was named, which only the page's own action allows. */
  type: ApiIntegrationType | null;
  /** In read → write order. null when neither a product nor an access was named. */
  access: IntegrationAccess[] | null;
}

const isAccess = (value: string): value is IntegrationAccess =>
  (ACCESS_ORDER as string[]).includes(value);

function describeTypes(types: ApiIntegrationType[]): string {
  return types.map((t) => `${t.type} (${t.label})`).join(", ");
}

/**
 * The `access` argument as a list of lower-case words. null when it was left
 * out (absent, null, "" or an empty list), "invalid" when it is not a list of
 * strings.
 */
function readAccess(value: unknown): string[] | null | "invalid" {
  if (value == null) return null;
  // One value, or several separated by commas, sent as a string.
  const raw = typeof value === "string" ? value.split(/[,\s]+/) : value;
  if (!Array.isArray(raw)) return "invalid";
  if (raw.some((v) => typeof v !== "string")) return "invalid";
  const words = (raw as string[]).map((v) => v.trim().toLowerCase()).filter((v) => v.length > 0);
  return words.length > 0 ? words : null;
}

/**
 * Checks a product and an access against what the API offers. Shared by the
 * `connect_integration` tool and the Integrations page's `open_connect_dialog`
 * action, so both refuse the same values with the same words.
 *
 * `caller` names the tool or action in the messages. With `typeRequired`
 * false a missing type is allowed (the dialog then opens for the user to
 * pick one).
 */
export function resolveConnectIntegration(
  types: ApiIntegrationType[],
  args: { type?: unknown; access?: unknown } | null | undefined,
  opts: { caller: string; typeRequired: boolean }
): ConnectIntegrationChoice | AjToolFailure {
  const wantedType = stringArg(args?.type);
  const wantedAccess = readAccess(args?.access);
  if (wantedAccess === "invalid") {
    return fail(
      `\`access\` must be a list containing "read", "write" or both, or null for everything the product offers.`,
      "invalid_arguments"
    );
  }

  if (!wantedType) {
    if (opts.typeRequired) {
      return fail(
        `${opts.caller} is missing a \`type\` argument. Valid types: ${describeTypes(types)}.`,
        "invalid_arguments"
      );
    }
    if (!wantedAccess) return { ok: true, type: null, access: null };
    const unknown = wantedAccess.filter((a) => !isAccess(a));
    if (unknown.length > 0) {
      return fail(
        `\`access\` can only contain: ${ACCESS_ORDER.join(", ")}. Not valid: ${unknown.join(", ")}.`,
        "invalid_arguments"
      );
    }
    return { ok: true, type: null, access: orderedAccess(wantedAccess.filter(isAccess)) };
  }

  const lowered = wantedType.toLowerCase();
  const type =
    types.find((t) => t.type === wantedType) ??
    types.find((t) => t.type.toLowerCase() === lowered || t.label.toLowerCase() === lowered);
  if (!type) {
    return fail(
      `no integration type named '${wantedType}'. Valid types: ${describeTypes(types)}.`,
      "invalid_arguments"
    );
  }

  const offered = orderedAccess(type.access_options);
  if (!wantedAccess) return { ok: true, type, access: offered };
  const notOffered = wantedAccess.filter((a) => !isAccess(a) || !offered.includes(a));
  if (notOffered.length > 0) {
    return fail(
      `\`access\` for ${type.type} can only contain: ${offered.join(", ")}. Not valid: ${notOffered.join(", ")}. Pass null for everything ${type.label} offers.`,
      "invalid_arguments"
    );
  }
  return { ok: true, type, access: orderedAccess(wantedAccess.filter(isAccess), offered) };
}

/** "Read and Write", "Read". */
export function accessPhrase(access: IntegrationAccess[]): string {
  return access.map((a) => ACCESS_LABELS[a]).join(" and ");
}

async function connectIntegration(
  deps: AjToolDeps,
  args: ConnectIntegrationArgs | null | undefined
): Promise<ConnectIntegrationResult> {
  if (!useOrgStore.getState().activeOrgId) {
    return fail("no organization is active in the dashboard; the user opens one on /app.", "no_organization");
  }

  let types: ApiIntegrationType[];
  try {
    types = await useIntegrationTypesStore.getState().ensureLoaded();
  } catch (err) {
    return apiFailure(err, "could not load the products that can be connected");
  }

  const choice = resolveConnectIntegration(types, args, {
    caller: "connect_integration",
    typeRequired: true,
  });
  if (!choice.ok) return choice;
  // `typeRequired` leaves no other case; this narrows the type.
  if (!choice.type || !choice.access) {
    return fail("connect_integration is missing a `type` argument.", "invalid_arguments");
  }
  const { type, access } = choice;
  const provider = providerLabel(type.provider);

  ajIntents.requestConnectIntegration({ type: type.type, access });
  deps.navigateTo(INTEGRATIONS_PATH);

  return waitingForUser(
    `The "Connect an integration" dialog is open on ${INTEGRATIONS_PATH} with ${type.label} selected and ${accessPhrase(access)} access ticked. The user clicks "Continue to ${provider}" and approves the access at ${provider}. Nothing is connected until they do.`,
    `The browser leaves the dashboard for ${provider} and returns to ${INTEGRATIONS_PATH} when the user has approved. After that, list_integrations shows the new integration: its integration_id is what goes in an agent's prompt. If the user cancels, at ${provider} or in the dialog, nothing is added.`,
    {
      type: type.type,
      label: type.label,
      provider: type.provider,
      access,
      page: INTEGRATIONS_PATH,
    }
  );
}

export function createIntegrationToolHandlers(deps: AjToolDeps): ToolHandlers<IntegrationTools> {
  return {
    connect_integration: async (args) => {
      try {
        return await connectIntegration(deps, args);
      } catch (err) {
        // Nothing was opened: do not leave an intent for a later visit to the page.
        ajIntents.takeConnectIntegration();
        return apiFailure(err, "connect_integration failed unexpectedly");
      }
    },
  };
}
