import type { ToolHandlers } from "@ajentify/chat";

import { ajIntents } from "@/lib/aj/intents";
import { toPhoneNumberSummary, type PhoneNumberSummary } from "@/lib/aj/summaries";
import {
  apiFailure,
  fail,
  ok,
  stringArg,
  waitingForUser,
  type AjToolDeps,
  type AjToolFailure,
  type AjToolOk,
  type AjToolWaiting,
} from "@/lib/aj/tool-result";
import { getErrorCode } from "@/lib/api/errors";
import { useAgentsStore } from "@/lib/stores/agents-store";
import { useModelsStore } from "@/lib/stores/models-store";
import { useOrgStore } from "@/lib/stores/org-store";
import { phoneNumbersActions, usePhoneNumbersStore } from "@/lib/stores/phone-numbers-store";
import { isE164, normalizePhoneInput } from "@/lib/telephony/e164";
import { twilioVoiceWebhookUrl } from "@/lib/telephony/instructions";
import {
  isTwilioAccountSid,
  looksLikeTwilioAuthToken,
  realtimeAgents,
} from "@/lib/telephony/twilio";
import type { ApiAgent, ApiLLMModel, ApiPhoneNumber } from "@/types/api";

/**
 * Aj's organization-wide tools for phone numbers.
 *
 * Registering a number needs the Twilio auth token, a secret only the user
 * types, so `register_phone_number` checks everything else, hands it to the
 * Phone numbers page and goes there; the page opens its connect dialog filled
 * in. The token is not an argument of any tool and is in no result.
 *
 * Routing a number to an agent carries no secret, so `set_phone_number_agent`
 * writes at once.
 */

export const PHONE_NUMBERS_PATH = "/app/phone-numbers";

export interface RegisterPhoneNumberArgs {
  /** E.164, e.g. "+61481613228". */
  phone_number?: string | null;
  friendly_name?: string | null;
  /** The agent that should answer; it must be on a realtime model. */
  agent_id?: string | null;
  /** The `AC…` account sid. An identifier, not a secret. */
  twilio_account_sid?: string | null;
}

export type RegisterPhoneNumberResult =
  | AjToolWaiting<{
      phone_number: string;
      friendly_name: string | null;
      agent_id: string | null;
      agent_name: string | null;
      /** Whether an account sid is filled in; the sid itself is not repeated. */
      has_twilio_account_sid: boolean;
      /** What the user sets on the number in the Twilio Console once it is registered. */
      voice_webhook: { url: string; method: "POST" };
      /** The page whose dialog is open. */
      page: string;
    }>
  | AjToolFailure;

export interface SetPhoneNumberAgentArgs {
  phone_number_id?: string | null;
  /** The agent that should answer, or null to detach the number. */
  agent_id?: string | null;
}

export type SetPhoneNumberAgentResult =
  | AjToolOk<{ phone_number: PhoneNumberSummary }>
  | AjToolFailure;

export type PhoneTools = {
  register_phone_number: { args: RegisterPhoneNumberArgs; result: RegisterPhoneNumberResult };
  set_phone_number_agent: { args: SetPhoneNumberAgentArgs; result: SetPhoneNumberAgentResult };
};

const NO_ORGANIZATION = "no organization is active in the dashboard; the user opens one on /app.";

// --- The values a registration starts from ---------------------------------------

/** The values of a registration that passed the checks. Never holds the auth token. */
export interface RegisterPhoneNumberChoice {
  ok: true;
  /** E.164. null when no number was given, which only the page's own action allows. */
  phone_number: string | null;
  friendly_name: string | null;
  agent: ApiAgent | null;
  twilio_account_sid: string | null;
}

const KNOWN_ARGUMENTS = ["phone_number", "friendly_name", "agent_id", "twilio_account_sid"];
const SECRET_ARGUMENT_NAME = /token|secret|password/i;

/**
 * The auth token sent as an argument: under a name of its own, or as the
 * value of one of the known arguments. Returns the name it came under.
 */
function findAuthToken(args: Record<string, unknown>): string | null {
  for (const [name, value] of Object.entries(args)) {
    if (typeof value !== "string" || value.trim() === "") continue;
    if (!KNOWN_ARGUMENTS.includes(name) && SECRET_ARGUMENT_NAME.test(name)) return name;
    if (looksLikeTwilioAuthToken(value)) return name;
  }
  return null;
}

/**
 * Checks what a registration starts from: the number is E.164 and not
 * registered yet, the account sid has the shape of one, the agent exists and
 * is on a realtime model. Shared by the `register_phone_number` tool and the
 * Phone numbers page's `open_connect_dialog` action, so both refuse the same
 * values with the same words.
 *
 * `caller` names the tool or action in the messages. With `numberRequired`
 * false a missing number is allowed (the user types it in the dialog).
 */
export async function resolveRegisterPhoneNumber(
  args: Record<string, unknown> | null | undefined,
  opts: { caller: string; numberRequired: boolean }
): Promise<RegisterPhoneNumberChoice | AjToolFailure> {
  const given = args ?? {};

  // Checked first, and never repeated in the message.
  const tokenArgument = findAuthToken(given);
  if (tokenArgument) {
    return fail(
      `\`${tokenArgument}\` looks like a Twilio auth token, which ${opts.caller} does not take: nothing was opened and the value was not used or stored by this tool. The user types the auth token into the dialog themselves. Call ${opts.caller} again without it, and do not ask for the token or repeat it in the chat.`,
      "secret_in_arguments"
    );
  }

  const rawNumber = stringArg(given.phone_number);
  const phoneNumber = normalizePhoneInput(rawNumber);
  if (!rawNumber && opts.numberRequired) {
    return fail(
      `${opts.caller} is missing a \`phone_number\` argument: the number in E.164 format, a + followed by the country code and number, for example +61400000000.`,
      "invalid_arguments"
    );
  }
  if (rawNumber && !isE164(phoneNumber)) {
    return fail(
      `'${rawNumber}' is not an E.164 phone number. Use a + followed by the country code and number with no leading zero, for example +61400000000, exactly as it appears in the Twilio Console. Ask the user for the country code if it is missing.`,
      "invalid_arguments"
    );
  }

  const accountSid = stringArg(given.twilio_account_sid);
  if (accountSid && !isTwilioAccountSid(accountSid)) {
    return fail(
      "`twilio_account_sid` is not a Twilio Account SID: those are 'AC' followed by 32 hexadecimal characters (34 in all). It is optional; pass null to leave it out.",
      "invalid_arguments"
    );
  }

  if (rawNumber) {
    let numbers: ApiPhoneNumber[];
    try {
      numbers = await usePhoneNumbersStore.getState().ensureLoaded();
    } catch (err) {
      return apiFailure(err, "could not load the organization's phone numbers");
    }
    const existing = numbers.find((n) => n.phone_number === phoneNumber);
    if (existing) {
      return fail(
        `${phoneNumber} is already registered in this organization (phone_number_id ${existing.phone_number_id}). To change which agent answers it, call set_phone_number_agent.`,
        "conflict"
      );
    }
  }

  const agentId = stringArg(given.agent_id);
  let agent: ApiAgent | null = null;
  if (agentId) {
    let agents: ApiAgent[];
    let models: ApiLLMModel[];
    try {
      [agents, models] = await Promise.all([
        useAgentsStore.getState().ensureLoaded(),
        useModelsStore.getState().ensureLoaded(),
      ]);
    } catch (err) {
      return apiFailure(err, "could not load the organization's agents and models");
    }
    agent = agents.find((a) => a.agent_id === agentId) ?? null;
    if (!agent) {
      return fail(
        `no agent with id '${agentId}' is in the active organization; list_agents returns the agent ids.`,
        "not_found"
      );
    }
    if (realtimeAgents([agent], models).length === 0) {
      return fail(
        `agent '${agent.agent_name}' (${agent.agent_id}) is on ${agent.model_id ?? "the default model"}, which is not a realtime model, and only an agent on a realtime model can answer calls. Either change its model to a realtime one in the agent builder (/app/agents/${agent.agent_id}) and save, then call ${opts.caller} again; or leave \`agent_id\` out and attach an agent later with set_phone_number_agent.`,
        "agent_not_realtime"
      );
    }
  }

  return {
    ok: true,
    phone_number: rawNumber ? phoneNumber : null,
    friendly_name: stringArg(given.friendly_name) || null,
    agent,
    twilio_account_sid: accountSid || null,
  };
}

// --- register_phone_number ---------------------------------------------------------

async function registerPhoneNumber(
  deps: AjToolDeps,
  args: RegisterPhoneNumberArgs | null | undefined
): Promise<RegisterPhoneNumberResult> {
  if (!useOrgStore.getState().activeOrgId) return fail(NO_ORGANIZATION, "no_organization");

  const choice = await resolveRegisterPhoneNumber(args as Record<string, unknown> | null | undefined, {
    caller: "register_phone_number",
    numberRequired: true,
  });
  if (!choice.ok) return choice;
  // `numberRequired` leaves no other case; this narrows the type.
  if (!choice.phone_number) {
    return fail("register_phone_number is missing a `phone_number` argument.", "invalid_arguments");
  }
  const { phone_number, friendly_name, agent, twilio_account_sid } = choice;

  ajIntents.requestRegisterPhoneNumber({
    phone_number,
    friendly_name,
    agent_id: agent?.agent_id ?? null,
    twilio_account_sid,
  });
  deps.navigateTo(PHONE_NUMBERS_PATH);

  const filledIn = [
    phone_number,
    friendly_name ? `the friendly name '${friendly_name}'` : null,
    agent ? `the answering agent '${agent.agent_name}'` : null,
    twilio_account_sid ? "the Twilio Account SID" : null,
  ].filter((part): part is string => part !== null);

  return waitingForUser(
    `The "Connect your own Twilio number" dialog is open on ${PHONE_NUMBERS_PATH} with ${filledIn.join(", ")} filled in. The user types their Twilio Auth Token into the dialog (Twilio Console → Account → API keys & tokens) and clicks Connect. Nothing is registered until they do. Never ask for the token in the chat.`,
    `After Connect the page shows the Twilio setup instructions: in the Twilio Console the user sets the number's voice webhook ("A call comes in") to the URL in voice_webhook with method POST. list_phone_numbers shows the number once it is registered${agent ? "" : "; set_phone_number_agent then chooses the agent that answers it"}.`,
    {
      phone_number,
      friendly_name,
      agent_id: agent?.agent_id ?? null,
      agent_name: agent?.agent_name ?? null,
      has_twilio_account_sid: twilio_account_sid !== null,
      voice_webhook: { url: twilioVoiceWebhookUrl(), method: "POST" as const },
      page: PHONE_NUMBERS_PATH,
    }
  );
}

// --- set_phone_number_agent --------------------------------------------------------

/** Agent names by id, for labelling the number. Best effort: an empty map on failure. */
async function loadAgentNames(): Promise<Map<string, string>> {
  try {
    const agents = await useAgentsStore.getState().ensureLoaded();
    return new Map(agents.map((a) => [a.agent_id, a.agent_name]));
  } catch {
    return new Map();
  }
}

async function setPhoneNumberAgent(
  args: SetPhoneNumberAgentArgs | null | undefined
): Promise<SetPhoneNumberAgentResult> {
  if (!useOrgStore.getState().activeOrgId) return fail(NO_ORGANIZATION, "no_organization");

  const phoneNumberId = stringArg(args?.phone_number_id);
  if (!phoneNumberId) {
    return fail(
      "set_phone_number_agent is missing a `phone_number_id` argument; list_phone_numbers returns the ids.",
      "invalid_arguments"
    );
  }
  // null detaches. A missing or empty value is refused rather than read as
  // null: a detached number stops answering calls.
  const detach = args?.agent_id === null;
  const agentId = stringArg(args?.agent_id);
  if (!detach && !agentId) {
    return fail(
      "set_phone_number_agent is missing an `agent_id` argument: the id of the agent that should answer (list_agents returns the ids), or null to detach the number from its agent.",
      "invalid_arguments"
    );
  }

  let numbers: ApiPhoneNumber[];
  try {
    numbers = await usePhoneNumbersStore.getState().ensureLoaded();
  } catch (err) {
    return apiFailure(err, "could not load the organization's phone numbers");
  }
  const current = numbers.find((n) => n.phone_number_id === phoneNumberId);
  if (!current) {
    return fail(
      `no phone number with id '${phoneNumberId}' is registered in the active organization; list_phone_numbers returns the ids.`,
      "not_found"
    );
  }

  let saved: ApiPhoneNumber;
  try {
    saved = detach
      ? await phoneNumbersActions.detach(phoneNumberId)
      : await phoneNumbersActions.attach(phoneNumberId, agentId);
  } catch (err) {
    if (detach) return apiFailure(err, `could not detach ${current.phone_number} from its agent`);
    const failure = apiFailure(
      err,
      `could not route ${current.phone_number} to agent '${agentId}'; the number is unchanged`
    );
    return getErrorCode(err) === "agent_not_realtime"
      ? {
          ...failure,
          error: `${failure.error}. Change the agent's model to a realtime one in the agent builder (/app/agents/${agentId}) and save, then call set_phone_number_agent again.`,
          code: "agent_not_realtime",
        }
      : failure;
  }

  return ok({ phone_number: toPhoneNumberSummary(saved, await loadAgentNames()) });
}

export function createPhoneToolHandlers(deps: AjToolDeps): ToolHandlers<PhoneTools> {
  return {
    register_phone_number: async (args) => {
      try {
        return await registerPhoneNumber(deps, args);
      } catch (err) {
        // Nothing was opened: do not leave an intent for a later visit to the page.
        ajIntents.takeRegisterPhoneNumber();
        return apiFailure(err, "register_phone_number failed unexpectedly");
      }
    },
    set_phone_number_agent: async (args) => {
      try {
        return await setPhoneNumberAgent(args);
      } catch (err) {
        return apiFailure(err, "set_phone_number_agent failed unexpectedly");
      }
    },
  };
}
