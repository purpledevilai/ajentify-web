import type {
  ApiIntegration,
  ApiIntegrationType,
  IntegrationAccess,
} from "@/types/api";

/**
 * Display helpers for integrations. The API owns the list of types
 * (`GET /integration-types`); this file only adds what the API does not
 * send: logos, provider names and wording.
 */

/** Official product marks served from /public/logos. Types without one fall back to an icon. */
export const INTEGRATION_TYPE_LOGOS: Record<string, string> = {
  gmail: "/logos/gmail.svg",
  google_calendar: "/logos/google-calendar.svg",
  google_sheets: "/logos/google-sheets.svg",
  google_docs: "/logos/google-docs.svg",
  google_drive: "/logos/google-drive.svg",
};

const PROVIDER_LABELS: Record<string, string> = {
  google: "Google",
  microsoft: "Microsoft",
  atlassian: "Atlassian",
};

/** Providers in the order their groups are shown; unknown ones follow. */
const PROVIDER_ORDER = ["google", "microsoft"];

export const ACCESS_ORDER: IntegrationAccess[] = ["read", "write"];

export const ACCESS_LABELS: Record<IntegrationAccess, string> = {
  read: "Read",
  write: "Write",
};

export const ACCESS_DESCRIPTIONS: Record<IntegrationAccess, string> = {
  read: "Agents can search, list and read.",
  write: "Agents can create, edit and send.",
};

export function providerLabel(provider: string | null | undefined): string {
  if (!provider) return "Other";
  return PROVIDER_LABELS[provider] ?? titleCase(provider);
}

/** Label for a type key: the API's label when the type is known, else a readable form of the key. */
export function integrationTypeLabel(
  type: string,
  types: ApiIntegrationType[]
): string {
  return types.find((t) => t.type === type)?.label ?? titleCase(type);
}

export interface IntegrationTypeGroup {
  provider: string;
  label: string;
  types: ApiIntegrationType[];
}

/** Groups types by provider, keeping the API's order within each group. */
export function groupTypesByProvider(
  types: ApiIntegrationType[]
): IntegrationTypeGroup[] {
  const groups = new Map<string, ApiIntegrationType[]>();
  for (const t of types) {
    const list = groups.get(t.provider);
    if (list) list.push(t);
    else groups.set(t.provider, [t]);
  }
  const rank = (p: string) => {
    const i = PROVIDER_ORDER.indexOf(p);
    return i === -1 ? PROVIDER_ORDER.length : i;
  };
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([provider, list]) => ({
      provider,
      label: providerLabel(provider),
      types: list,
    }));
}

/** `access` limited to what the type offers, in read → write order. */
export function orderedAccess(
  access: Iterable<IntegrationAccess>,
  options: IntegrationAccess[] = ACCESS_ORDER
): IntegrationAccess[] {
  const chosen = new Set(access);
  return ACCESS_ORDER.filter((a) => chosen.has(a) && options.includes(a));
}

/**
 * The fields handed to Aj (page data and the `list_integrations` tool).
 * Picked explicitly so nothing beyond the public shape can ride along.
 */
export function toIntegrationSummary(i: ApiIntegration) {
  return {
    integration_id: i.integration_id,
    org_id: i.org_id,
    type: i.type,
    provider: i.provider,
    account: i.account,
    granted_scopes: i.granted_scopes,
    access: i.access,
    status: i.status,
    created_at: i.created_at,
    updated_at: i.updated_at,
  };
}

function titleCase(key: string): string {
  return key
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
