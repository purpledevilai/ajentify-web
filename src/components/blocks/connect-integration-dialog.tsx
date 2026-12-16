"use client";

import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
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
import { Skeleton } from "@/components/ui/skeleton";
import { IntegrationLogo } from "@/components/blocks/integration-logo";
import { integrationsApi } from "@/lib/api/integrations";
import { getErrorMessage } from "@/lib/api/errors";
import { rememberAjConversation } from "@/lib/aj/resume";
import { useOrgStore } from "@/lib/stores/org-store";
import { useIntegrationTypesStore } from "@/lib/stores/integrations-store";
import {
  ACCESS_DESCRIPTIONS,
  ACCESS_LABELS,
  ACCESS_ORDER,
  groupTypesByProvider,
  orderedAccess,
  providerLabel,
} from "@/lib/integrations/display";
import type {
  ApiIntegration,
  ApiIntegrationType,
  IntegrationAccess,
} from "@/types/api";

/** What the form starts from when something other than the user chose it (Aj). */
export interface ConnectIntegrationInitialValues {
  /** Integration type key to select, e.g. "gmail". */
  type?: string | null;
  /** The access to tick. Absent, null or empty: everything, as in a dialog a person opens. */
  access?: IntegrationAccess[] | null;
}

/** What the form holds now, for the page to tell Aj. Nothing in it is secret. */
export interface ConnectIntegrationDialogState {
  /** The selected integration type key; null until a product is picked. */
  type: string | null;
  /** The ticked access, limited to what the product offers. */
  access: IntegrationAccess[];
  /** The browser is being handed to the provider. */
  submitting: boolean;
}

export interface ConnectIntegrationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * Reconnect an existing integration: the product is fixed to its type and
   * its current access is preselected.
   */
  reconnect?: ApiIntegration | null;
  /** Product and access the form starts with. Ignored when `reconnect` is set. */
  initialValues?: ConnectIntegrationInitialValues | null;
  /**
   * Change it to start the form again from `initialValues` while the dialog
   * is already open.
   */
  formKey?: string | number;
  /** Called with the form's values when it mounts and whenever they change. */
  onStateChange?: (state: ConnectIntegrationDialogState) => void;
}

/**
 * Picks a product and its access, then sends the browser to the provider's
 * consent screen. The provider returns to `/app/integrations/callback`.
 */
export function ConnectIntegrationDialog({
  open,
  onOpenChange,
  reconnect = null,
  initialValues = null,
  formKey,
  onStateChange,
}: ConnectIntegrationDialogProps) {
  // Lives out here so the dialog can't be dismissed while the browser is
  // being handed to the provider.
  const [submitting, setSubmitting] = useState(false);

  // Coming back from the provider with the Back button can restore this page
  // from the back/forward cache, still mid-submit. Unlock it.
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) setSubmitting(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!submitting) onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-xl">
        {/* The form mounts with the popup, so every open starts fresh. */}
        <ConnectForm
          key={formKey}
          reconnect={reconnect}
          initialValues={initialValues}
          submitting={submitting}
          setSubmitting={setSubmitting}
          onStateChange={onStateChange}
        />
      </DialogContent>
    </Dialog>
  );
}

function ConnectForm({
  reconnect,
  initialValues,
  submitting,
  setSubmitting,
  onStateChange,
}: {
  reconnect: ApiIntegration | null;
  initialValues: ConnectIntegrationInitialValues | null;
  submitting: boolean;
  setSubmitting: (next: boolean) => void;
  onStateChange?: (state: ConnectIntegrationDialogState) => void;
}) {
  const orgId = useOrgStore((s) => s.activeOrgId);
  const types = useIntegrationTypesStore((s) => s.data);
  const typesLoaded = useIntegrationTypesStore((s) => s.loaded);
  const typesError = useIntegrationTypesStore((s) => s.error);
  const ensureTypes = useIntegrationTypesStore((s) => s.ensureLoaded);
  const refreshTypes = useIntegrationTypesStore((s) => s.refresh);

  // Initial values are read once: the form mounts with the popup.
  const [pickedType, setPickedType] = useState<string | null>(initialValues?.type ?? null);
  // The user's ticks. What is sent is this limited to what the product offers.
  const [ticked, setTicked] = useState<IntegrationAccess[]>(() =>
    reconnect
      ? reconnect.access.length
        ? reconnect.access
        : ACCESS_ORDER
      : initialValues?.access?.length
        ? initialValues.access
        : ACCESS_ORDER
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // The store keeps the failure in `error`; nothing more to do with it here.
    ensureTypes().catch(() => undefined);
  }, [ensureTypes]);

  const selectedType = reconnect?.type ?? pickedType;
  const selected: ApiIntegrationType | undefined = types.find(
    (t) => t.type === selectedType
  );
  const access = selected ? orderedAccess(ticked, selected.access_options) : [];
  const canSubmit = !!selected && access.length > 0 && !submitting;

  // Until the types have loaded there is nothing to limit the ticks by.
  const shownAccess = (selected ? access : orderedAccess(ticked)).join(",");
  useEffect(() => {
    onStateChange?.({
      type: selectedType,
      access: shownAccess ? (shownAccess.split(",") as IntegrationAccess[]) : [],
      submitting,
    });
  }, [onStateChange, selectedType, shownAccess, submitting]);

  function toggle(option: IntegrationAccess, on: boolean) {
    setTicked((prev) =>
      on ? [...prev.filter((a) => a !== option), option] : prev.filter((a) => a !== option)
    );
  }

  async function onContinue() {
    if (!selected || access.length === 0 || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const { auth_url } = await integrationsApi.authUrl({
        type: selected.type,
        access,
        org_id: orgId ?? undefined,
      });
      // Leaves the app; `submitting` stays on until the page unloads. The
      // conversation with Aj is put back when the provider returns.
      rememberAjConversation();
      window.location.assign(auth_url);
    } catch (err) {
      setError(getErrorMessage(err, "Could not start the connection"));
      setSubmitting(false);
    }
  }

  const unknownReconnectType = !!reconnect && typesLoaded && !selected;

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {reconnect
            ? `Reconnect ${selected?.label ?? "integration"}`
            : "Connect an integration"}
        </DialogTitle>
        <DialogDescription>
          {reconnect ? (
            <>
              Sign in
              {reconnect.account && (
                <>
                  {" as "}
                  <span className="text-foreground font-medium">
                    {reconnect.account}
                  </span>
                </>
              )}{" "}
              again to restore this integration. Signing in with a different
              account adds it as a separate integration.
            </>
          ) : (
            "Choose a product and what your agents may do in it. You'll sign in with the provider to approve."
          )}
        </DialogDescription>
      </DialogHeader>

      <div className="max-h-[65vh] space-y-5 overflow-y-auto">
        {!typesLoaded && typesError ? (
          <div className="space-y-2">
            <p className="text-destructive text-sm">
              Could not load the available integrations.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => refreshTypes().catch(() => undefined)}
            >
              Try again
            </Button>
          </div>
        ) : !typesLoaded ? (
          <div className="grid gap-2 sm:grid-cols-2" aria-label="Loading integrations">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : unknownReconnectType ? (
          <p className="text-muted-foreground text-sm">
            This integration can&apos;t be reconnected from here.
          </p>
        ) : reconnect ? null : (
          groupTypesByProvider(types).map((group) => (
            <section key={group.provider} className="space-y-2">
              <h3 className="text-muted-foreground font-mono text-[10px] tracking-[0.14em] uppercase">
                {group.label}
              </h3>
              <div className="grid gap-2 sm:grid-cols-2">
                {group.types.map((t) => {
                  const active = t.type === selectedType;
                  return (
                    <button
                      key={t.type}
                      type="button"
                      onClick={() => setPickedType(t.type)}
                      aria-pressed={active}
                      disabled={submitting}
                      className={cn(
                        "border-border bg-background hover:border-primary/40 hover:bg-muted/40 relative flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-left transition-colors",
                        "focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60",
                        active && "border-primary/60 bg-primary/5"
                      )}
                    >
                      <IntegrationLogo type={t.type} />
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {t.label}
                      </span>
                      {active && (
                        <Check className="text-primary size-4 shrink-0" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          ))
        )}

        {selected && (
          <fieldset className="space-y-2" disabled={submitting}>
            <legend className="text-sm font-medium">
              Access for {selected.label}
            </legend>
            {ACCESS_ORDER.filter((o) => selected.access_options.includes(o)).map(
              (option) => (
                <label key={option} className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="accent-primary mt-0.5 size-4 cursor-pointer"
                    checked={ticked.includes(option)}
                    onChange={(e) => toggle(option, e.target.checked)}
                  />
                  <span>
                    <span className="font-medium">{ACCESS_LABELS[option]}</span>
                    <span className="text-muted-foreground block text-xs">
                      {ACCESS_DESCRIPTIONS[option]}
                    </span>
                  </span>
                </label>
              )
            )}
            {access.length === 0 && (
              <p className="text-destructive text-xs" role="alert">
                Choose at least one.
              </p>
            )}
          </fieldset>
        )}

        {!unknownReconnectType && (
          <p className="text-muted-foreground text-xs leading-5">
            You can connect the same product for several accounts. Each
            connection only gets the access you choose here.
          </p>
        )}

        {error && <p className="text-destructive text-sm">{error}</p>}
      </div>

      <DialogFooter>
        <DialogClose
          render={
            <Button type="button" variant="ghost" size="md" disabled={submitting}>
              Cancel
            </Button>
          }
        />
        <Button
          type="button"
          variant="gradient"
          size="md"
          disabled={!canSubmit}
          onClick={() => void onContinue()}
        >
          {submitting && <Loader2 className="size-4 animate-spin" />}
          {selected
            ? `Continue to ${providerLabel(selected.provider)}`
            : "Continue"}
        </Button>
      </DialogFooter>
    </>
  );
}
