"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  integrationsActions,
  useIntegrationTypesStore,
} from "@/lib/stores/integrations-store";
import { integrationTypeLabel } from "@/lib/integrations/display";
import { getErrorMessage } from "@/lib/api/errors";

/**
 * Where every provider (Google, Microsoft) sends the user back after consent.
 * `state` is opaque and signed by the API, which also knows the provider and
 * org from it — nothing here inspects it.
 */
function IntegrationCallback() {
  const router = useRouter();
  const sp = useSearchParams();
  const code = sp.get("code");
  const state = sp.get("state");
  const providerError = sp.get("error");
  const providerErrorDescription = sp.get("error_description");

  const [exchangeError, setExchangeError] = useState<string | null>(null);
  // Effects run twice in development; the code can only be exchanged once.
  const ran = useRef(false);

  const cancelled = providerError === "access_denied";
  const queryError = providerError
    ? cancelled
      ? "Access wasn't granted, so nothing was connected."
      : (providerErrorDescription ?? providerError)
    : !code || !state
      ? "This link is missing the details needed to finish connecting."
      : null;

  useEffect(() => {
    if (queryError || !code || !state) return;
    if (ran.current) return;
    ran.current = true;
    integrationsActions
      .completeAuth({ code, state })
      .then((integration) => {
        const label = integrationTypeLabel(
          integration.type,
          useIntegrationTypesStore.getState().data
        );
        toast.success(
          integration.account
            ? `Connected ${label} · ${integration.account}`
            : `Connected ${label}`
        );
        router.replace(
          `/app/integrations?connected=${encodeURIComponent(integration.integration_id)}`
        );
      })
      .catch((err: unknown) => {
        setExchangeError(getErrorMessage(err, "Could not finish connecting"));
      });
  }, [queryError, code, state, router]);

  const error = queryError ?? exchangeError;

  return (
    <div className="mx-auto max-w-md space-y-3 py-16 text-center">
      {error ? (
        <>
          <h1 className="text-lg font-semibold">
            {cancelled ? "Connection cancelled" : "Connection failed"}
          </h1>
          <p className={cancelled ? "text-muted-foreground text-sm" : "text-destructive text-sm"}>
            {error}
          </p>
          <Link href="/app/integrations" className="text-foreground text-sm underline">
            Back to integrations
          </Link>
        </>
      ) : (
        <p className="text-muted-foreground">Finishing the connection…</p>
      )}
    </div>
  );
}

export default function IntegrationCallbackPage() {
  return (
    <Suspense
      fallback={<p className="text-muted-foreground py-16 text-center">Loading…</p>}
    >
      <IntegrationCallback />
    </Suspense>
  );
}
