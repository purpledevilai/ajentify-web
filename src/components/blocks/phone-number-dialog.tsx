"use client";

import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/primitives/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PasswordInput } from "@/components/ui/password-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getErrorCode, getErrorMessage } from "@/lib/api/errors";
import { useIsMobile } from "@/lib/hooks/use-media-query";
import { useAgentsStore } from "@/lib/stores/agents-store";
import { useModelsStore } from "@/lib/stores/models-store";
import { phoneNumbersActions } from "@/lib/stores/phone-numbers-store";
import { isE164, normalizePhoneInput } from "@/lib/telephony/e164";
import { isTwilioAccountSid, realtimeAgents } from "@/lib/telephony/twilio";
import { cn } from "@/lib/utils";
import type {
  ApiPhoneNumber,
  CreatePhoneNumberParams,
  UpdatePhoneNumberParams,
} from "@/types/api";

// Kept as exports of this module for the callers that import them from here.
export { isTwilioAccountSid, realtimeAgents };

/**
 * What the connect form starts from when something other than the user
 * filled it in (Aj). There is no auth token here and there must never be:
 * the token is typed by the user, into the field.
 */
export interface PhoneNumberInitialValues {
  /** E.164, e.g. "+61481613228". */
  phone_number?: string | null;
  friendly_name?: string | null;
  /** The agent to pre-select; it must be on a realtime model. */
  agent_id?: string | null;
  twilio_account_sid?: string | null;
}

/**
 * What the connect form holds now, for the page to tell Aj. The auth token is
 * not part of it, only whether one has been typed.
 */
export interface PhoneNumberDialogState {
  /** The number as it would be sent; "" while the field is empty. */
  phone_number: string;
  phone_number_valid: boolean;
  friendly_name: string | null;
  agent_id: string | null;
  has_twilio_account_sid: boolean;
  twilio_account_sid_valid: boolean;
  auth_token_entered: boolean;
  submitting: boolean;
  /** The error shown after a failed Connect, e.g. "That number is already registered." */
  error: string | null;
}

export interface PhoneNumberDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** When set the dialog edits this number; otherwise it connects a new one. */
  phoneNumber?: ApiPhoneNumber | null;
  /** Pre-select an agent when connecting (e.g. from the agent builder). */
  defaultAgentId?: string | null;
  /** Values the connect form starts with. Ignored when editing. */
  initialValues?: PhoneNumberInitialValues | null;
  /**
   * Change it to start the form again from `initialValues` while the dialog
   * is already open.
   */
  formKey?: string | number;
  /** Called with the connect form's values when it mounts and whenever they change. */
  onStateChange?: (state: PhoneNumberDialogState) => void;
  onSaved?: (phoneNumber: ApiPhoneNumber, mode: "created" | "updated") => void;
}

const NO_AGENT = "__none__";
const AUTH_TOKEN_FIELD_ID = "phone-auth-token";

const KNOWN_ERROR_CODES: Record<string, string> = {
  phone_number_exists: "That number is already registered.",
  phone_number_taken: "That number is already registered.",
  invalid_phone_number: "That number isn't valid E.164.",
  agent_not_realtime: "Only agents on a realtime model can answer calls.",
};

function friendlyError(err: unknown, fallback: string): string {
  const code = getErrorCode(err);
  const serverMsg = getErrorMessage(err, "");
  if (code && KNOWN_ERROR_CODES[code]) {
    return serverMsg ? `${KNOWN_ERROR_CODES[code]} ${serverMsg}` : KNOWN_ERROR_CODES[code];
  }
  const status = (err as { status?: number } | null)?.status;
  if (status === 409) return serverMsg || "That number is already registered.";
  return serverMsg || fallback;
}

/**
 * "Connect your own Twilio number" (create) / "Edit number" (update) dialog.
 * Create posts `/phone-number` with the (required) Twilio Auth Token; edit
 * posts `/phone-number/{id}` with the friendly name, an optional replacement
 * token and a set/clear of the Account SID restriction.
 */
export function PhoneNumberDialog({
  open,
  onOpenChange,
  phoneNumber = null,
  defaultAgentId = null,
  initialValues = null,
  formKey,
  onStateChange,
  onSaved,
}: PhoneNumberDialogProps) {
  const [session, setSession] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const isMobile = useIsMobile();

  const handleOpenChange = (next: boolean) => {
    if (submitting) return;
    if (!next) setSession((n) => n + 1);
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        // A form that opens with the number already filled in (Aj did that)
        // leaves the user one thing to type: start them in that field.
        initialFocus={
          !phoneNumber && initialValues?.phone_number
            ? () => document.getElementById(AUTH_TOKEN_FIELD_ID) ?? true
            : undefined
        }
        className={
          isMobile
            ? "fixed inset-0 top-0 left-0 flex h-[100dvh] max-h-[100dvh] w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 ring-0 data-open:zoom-in-100 data-closed:zoom-out-100"
            : "flex max-h-[min(85vh,720px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg"
        }
      >
        <DialogHeader
          className={cn(
            "border-border shrink-0 border-b px-5 py-4",
            isMobile && "px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))]"
          )}
        >
          <DialogTitle>
            {phoneNumber ? "Edit number" : "Connect your own Twilio number"}
          </DialogTitle>
          <DialogDescription>
            {phoneNumber
              ? "Change the label, replace the Twilio Auth Token Ajentify verifies calls with, or restrict calls to one Twilio account."
              : "Register a number you already own in Twilio. After saving you'll get the webhook URL to paste into the Twilio Console."}
          </DialogDescription>
        </DialogHeader>
        <PhoneNumberForm
          key={`${phoneNumber?.phone_number_id ?? "new"}:${session}:${formKey ?? ""}`}
          phoneNumber={phoneNumber}
          defaultAgentId={defaultAgentId}
          initialValues={phoneNumber ? null : initialValues}
          onStateChange={phoneNumber ? undefined : onStateChange}
          isMobile={isMobile}
          submitting={submitting}
          setSubmitting={setSubmitting}
          onSaved={(n, mode) => {
            setSession((s) => s + 1);
            onOpenChange(false);
            onSaved?.(n, mode);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

interface PhoneNumberFormProps {
  phoneNumber: ApiPhoneNumber | null;
  defaultAgentId: string | null;
  initialValues: PhoneNumberInitialValues | null;
  onStateChange?: (state: PhoneNumberDialogState) => void;
  isMobile: boolean;
  submitting: boolean;
  setSubmitting: (v: boolean) => void;
  onSaved: (phoneNumber: ApiPhoneNumber, mode: "created" | "updated") => void;
}

function PhoneNumberForm({
  phoneNumber,
  defaultAgentId,
  initialValues,
  onStateChange,
  isMobile,
  submitting,
  setSubmitting,
  onSaved,
}: PhoneNumberFormProps) {
  const editing = phoneNumber !== null;
  const agents = useAgentsStore((s) => s.data);
  const ensureAgents = useAgentsStore((s) => s.ensureLoaded);
  const models = useModelsStore((s) => s.data);
  const ensureModels = useModelsStore((s) => s.ensureLoaded);

  // The agent picker only lists agents on a realtime model, so both lists must be
  // loaded — a direct visit to /app/phone-numbers has neither yet.
  useEffect(() => {
    if (!editing) {
      ensureAgents().catch(() => {});
      ensureModels().catch(() => {});
    }
  }, [editing, ensureAgents, ensureModels]);

  const candidates = useMemo(() => realtimeAgents(agents, models), [agents, models]);

  // Initial values are read once: the form is remounted to start again. The
  // auth token always starts empty.
  const [number, setNumber] = useState(initialValues?.phone_number ?? "");
  const [friendlyName, setFriendlyName] = useState(
    phoneNumber?.friendly_name ?? initialValues?.friendly_name ?? ""
  );
  const [authToken, setAuthToken] = useState("");
  const [accountSid, setAccountSid] = useState(
    phoneNumber?.twilio_account_sid ?? initialValues?.twilio_account_sid ?? ""
  );
  const [agentId, setAgentId] = useState<string>(
    initialValues?.agent_id ?? defaultAgentId ?? NO_AGENT
  );
  const [error, setError] = useState<string | null>(null);

  const normalized = normalizePhoneInput(number);
  const numberTouched = number.trim().length > 0;
  const numberValid = isE164(normalized);
  const numberHint =
    numberTouched && !numberValid
      ? "Use E.164 format: a + followed by the country code and number, e.g. +61400000000."
      : null;

  const token = authToken.trim();
  const tokenValid = token.length > 0;

  const sidTrimmed = accountSid.trim();
  const sidTouched = sidTrimmed.length > 0;
  const sidValid = !sidTouched || isTwilioAccountSid(sidTrimmed);
  const sidHint = sidTouched && !sidValid ? "Account SIDs start with AC and are 34 characters." : null;

  const canSubmit = !submitting && sidValid && (editing || (numberValid && tokenValid));

  const shownFriendlyName = friendlyName.trim();
  useEffect(() => {
    // Whether a token has been typed, never the token.
    onStateChange?.({
      phone_number: normalized,
      phone_number_valid: numberValid,
      friendly_name: shownFriendlyName || null,
      agent_id: agentId === NO_AGENT ? null : agentId,
      has_twilio_account_sid: sidTouched,
      twilio_account_sid_valid: sidValid,
      auth_token_entered: tokenValid,
      submitting,
      error,
    });
  }, [
    onStateChange,
    normalized,
    numberValid,
    shownFriendlyName,
    agentId,
    sidTouched,
    sidValid,
    tokenValid,
    submitting,
    error,
  ]);

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    const name = friendlyName.trim() ? friendlyName.trim() : null;
    try {
      if (editing) {
        const body: UpdatePhoneNumberParams = { friendly_name: name };
        if (token) body.twilio_auth_token = token;
        // Empty field clears a stored sid; unchanged is omitted.
        if (sidTrimmed !== (phoneNumber.twilio_account_sid ?? "")) {
          body.twilio_account_sid = sidTrimmed ? sidTrimmed : null;
        }
        const saved = await phoneNumbersActions.update(phoneNumber.phone_number_id, body);
        toast.success("Number updated");
        setSubmitting(false);
        onSaved(saved, "updated");
      } else {
        const body: CreatePhoneNumberParams = {
          phone_number: normalized,
          twilio_auth_token: token,
          friendly_name: name,
        };
        if (sidTrimmed) body.twilio_account_sid = sidTrimmed;
        if (agentId !== NO_AGENT) body.agent_id = agentId;
        const saved = await phoneNumbersActions.create(body);
        toast.success(`Connected ${saved.phone_number}`);
        setSubmitting(false);
        onSaved(saved, "created");
      }
    } catch (err) {
      setError(friendlyError(err, editing ? "Failed to update number" : "Failed to connect number"));
      setSubmitting(false);
    }
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        void handleSubmit();
      }}
    >
      <div
        className={cn(
          "min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4",
          isMobile && "overscroll-contain px-4 py-3"
        )}
      >
        {editing ? (
          <div className="space-y-1">
            <Label>Phone number</Label>
            <p className="text-foreground font-mono text-sm">{phoneNumber.phone_number}</p>
          </div>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="phone-number">Phone number</Label>
            <Input
              id="phone-number"
              inputMode="tel"
              autoComplete="off"
              placeholder="+61400000000"
              className="font-mono"
              value={number}
              aria-invalid={numberTouched && !numberValid ? true : undefined}
              onChange={(e) => setNumber(e.target.value)}
            />
            <p className={cn("text-xs", numberHint ? "text-destructive" : "text-muted-foreground")}>
              {numberHint ?? "E.164 format, exactly as it appears in your Twilio Console."}
            </p>
          </div>
        )}

        <div className="space-y-2">
          <Label htmlFor="phone-auth-token">
            {editing ? "Replace Twilio Auth Token" : "Twilio Auth Token"}
          </Label>
          <PasswordInput
            id={AUTH_TOKEN_FIELD_ID}
            autoComplete="off"
            value={authToken}
            onChange={(e) => setAuthToken(e.target.value)}
            placeholder={editing ? "Leave blank to keep the stored token" : "Required"}
          />
          <p className="text-muted-foreground text-xs">
            {editing
              ? "Only needed if you rotated the token in Twilio. The stored token is never shown."
              : "Twilio Console → Account → API keys & tokens. Ajentify uses it only to verify that calls really come from your Twilio account; it is never shown again."}
          </p>
        </div>

        <div className="space-y-2">
          <Label htmlFor="phone-account-sid">Twilio Account SID</Label>
          <Input
            id="phone-account-sid"
            autoComplete="off"
            placeholder="ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
            className="font-mono"
            value={accountSid}
            aria-invalid={sidHint ? true : undefined}
            onChange={(e) => setAccountSid(e.target.value)}
          />
          <p className={cn("text-xs", sidHint ? "text-destructive" : "text-muted-foreground")}>
            {sidHint ??
              (editing && phoneNumber.twilio_account_sid
                ? "If set, only calls from this account are accepted. Clear the field to accept any account."
                : "Optional. If set, only calls from this account are accepted.")}
          </p>
        </div>

        <div className="space-y-2">
          <Label htmlFor="phone-friendly-name">Friendly name</Label>
          <Input
            id="phone-friendly-name"
            value={friendlyName}
            onChange={(e) => setFriendlyName(e.target.value)}
            placeholder="Front desk"
          />
        </div>

        {!editing && (
          <div className="space-y-2">
            <Label htmlFor="phone-agent">Answering agent</Label>
            <Select
              value={agentId}
              onValueChange={(v) => {
                if (typeof v === "string") setAgentId(v);
              }}
            >
              <SelectTrigger id="phone-agent" className="w-full" aria-label="Answering agent">
                <SelectValue>
                  {(value) =>
                    value === NO_AGENT || typeof value !== "string"
                      ? "No agent yet"
                      : (candidates.find((a) => a.agent_id === value)?.agent_name ?? value)
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_AGENT}>No agent yet</SelectItem>
                {candidates.map((a) => (
                  <SelectItem key={a.agent_id} value={a.agent_id}>
                    {a.agent_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-muted-foreground text-xs">
              Only agents on a realtime model are listed. You can attach one later from
              the agent builder.
            </p>
          </div>
        )}

        {error && <p className="text-destructive text-sm">{error}</p>}
      </div>

      <DialogFooter
        className={cn(
          "mx-0 mb-0 shrink-0 rounded-b-xl",
          isMobile && "rounded-none pb-[max(1rem,env(safe-area-inset-bottom))]"
        )}
      >
        <DialogClose
          render={
            <Button type="button" variant="ghost" size="md" disabled={submitting}>
              Cancel
            </Button>
          }
        />
        <Button type="submit" variant="gradient" size="md" disabled={!canSubmit}>
          {submitting && <Loader2 className="size-4 animate-spin" />}
          {submitting
            ? editing
              ? "Saving…"
              : "Connecting…"
            : editing
              ? "Save"
              : "Connect"}
        </Button>
      </DialogFooter>
    </form>
  );
}
