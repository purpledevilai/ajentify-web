import type {
  ApiDefaultTool,
  ApiIntegrationType,
  IntegrationAccess,
} from "@/types/api";
import { agentMentionsIntegration } from "@/lib/agents/references";
import type { DefaultToolCategory } from "@/lib/constants/default-tool-categories";
import { integrationTypeLabel, orderedAccess } from "./display";

/**
 * What wiring an integration (one connected Google or Microsoft account, for
 * one product) into an agent consists of: a paragraph in the system prompt
 * that gives the agent the `integration_id`, and the product's built-in
 * tools. The counterpart of `@/lib/filesystems/snippet` and
 * `@/lib/filesystems/tools`. Aj's `attach_integration` / `detach_integration`
 * page actions in the agent builder are the only callers: the builder has no
 * button for this.
 */

// --- The prompt paragraph ----------------------------------------------------

export interface SnippetIntegration {
  integration_id: string;
  type: string;
  account: string | null;
  access: IntegrationAccess[];
}

/** How every paragraph built here starts; `isIntegrationSnippet` relies on it. */
const SNIPPET_LEAD = "You have a connected ";

/** The id as the paragraph writes it. */
function idClause(integrationId: string): string {
  return `(integration_id \`${integrationId}\`)`;
}

/** Collapse whitespace so the paragraph stays on one line. */
function oneLine(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/**
 * The standard one-paragraph snippet. `product` is the display name of the
 * integration's type ("Gmail", "Google Calendar").
 */
export function buildIntegrationSnippet(
  integration: SnippetIntegration,
  product: string
): string {
  const name = oneLine(product);
  const account = integration.account ? oneLine(integration.account) : "";
  // Read, then write: the API derives read from write, so this is "read" or both.
  const levels = orderedAccess(integration.access);
  const access =
    levels.length === 0
      ? ""
      : ` with ${levels.join(" and ")} access${levels.length === 1 ? " only" : ""}`;
  return (
    `${SNIPPET_LEAD}${name} account${account ? `, ${account}` : ""} ` +
    `${idClause(integration.integration_id)}${access}. ` +
    `Pass this integration_id to every ${name} tool you call.` +
    (isReadOnlyAccess(integration.access)
      ? ` Do not call ${name} tools that create, change, send or delete: this account does not allow them.`
      : "")
  );
}

/** Read access without write: the product's write tools cannot work with it. */
export function isReadOnlyAccess(access: IntegrationAccess[]): boolean {
  return access.includes("read") && !access.includes("write");
}

/**
 * Whether the prompt contains the id anywhere. The same test as
 * `agentMentionsIntegration`, which the Integrations page uses to say which
 * agents a deletion affects: the id in the prompt is the only link between an
 * agent and an integration.
 */
export function promptMentionsIntegration(
  prompt: string,
  integrationId: string
): boolean {
  return agentMentionsIntegration({ prompt }, integrationId);
}

/** Ids of the known integrations the prompt mentions, in the order they first appear. */
export function referencedIntegrationIds(
  prompt: string,
  knownIds: Iterable<string>
): string[] {
  const found: Array<{ id: string; at: number }> = [];
  for (const id of new Set(knownIds)) {
    const at = id ? prompt.indexOf(id) : -1;
    if (at !== -1) found.push({ id, at });
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.id);
}

/** Whether `paragraph` is a paragraph built here for `integrationId`. */
export function isIntegrationSnippet(
  paragraph: string,
  integrationId: string
): boolean {
  return (
    paragraph.trimStart().startsWith(SNIPPET_LEAD) &&
    paragraph.includes(idClause(integrationId))
  );
}

/**
 * Insert the snippet with exactly one blank line before it. No-op when the
 * prompt already mentions the integration, in the snippet or in the user's
 * own words.
 */
export function attachIntegrationToPrompt(
  prompt: string,
  integration: SnippetIntegration,
  product: string
): string {
  if (promptMentionsIntegration(prompt, integration.integration_id)) return prompt;
  const snippet = buildIntegrationSnippet(integration, product);
  const trimmed = prompt.replace(/\s+$/, "");
  return trimmed.length === 0 ? snippet : `${trimmed}\n\n${snippet}`;
}

export interface DetachedIntegrationPrompt {
  /** The prompt without the snippet; the same string when nothing was removed. */
  prompt: string;
  /** Number of snippet paragraphs removed. */
  removed: number;
  /** Whether the id is still written somewhere in `prompt`. */
  stillMentioned: boolean;
}

/**
 * Remove the snippet paragraph for `integrationId`, and nothing else.
 *
 * Unlike `detachFilesystemFromPrompt`, a paragraph that mentions the id but
 * was not built here is kept. Until `attach_integration` existed every agent
 * that uses an integration got the id written into its prompt by hand, often
 * in a paragraph that says more than that, and this is called by Aj rather
 * than by a person looking at the prompt. The caller is told through
 * `stillMentioned` and can point Aj at `edit_prompt`.
 *
 * Text outside the removed paragraph is left as it was, blank lines included.
 */
export function detachIntegrationFromPrompt(
  prompt: string,
  integrationId: string
): DetachedIntegrationPrompt {
  if (!promptMentionsIntegration(prompt, integrationId)) {
    return { prompt, removed: 0, stillMentioned: false };
  }
  // Paragraphs at the even indexes, the blank lines between them at the odd ones.
  const parts = prompt.split(/(\n[ \t]*\n)/);
  const kept: string[] = [];
  let removed = 0;
  for (let i = 0; i < parts.length; i += 2) {
    if (isIntegrationSnippet(parts[i], integrationId)) {
      removed += 1;
      continue;
    }
    // A kept paragraph brings the blank line before it, unless it is now the first.
    if (kept.length > 0) kept.push(parts[i - 1]);
    kept.push(parts[i]);
  }
  if (removed === 0) return { prompt, removed: 0, stillMentioned: true };
  const next = kept.join("");
  return {
    prompt: next,
    removed,
    stillMentioned: promptMentionsIntegration(next, integrationId),
  };
}

// --- The product's built-in tools --------------------------------------------

/**
 * The `/default-tools` category that holds each integration type's tools.
 * Keys are integration type keys (`GET /integration-types`); values are
 * category names (`ToolRegistry.py` in the API).
 */
export const INTEGRATION_TOOL_CATEGORIES: Record<string, DefaultToolCategory> = {
  gmail: "Gmail",
  google_calendar: "Google Calendar",
  google_sheets: "Google Sheets",
  google_docs: "Google Docs",
  google_drive: "Google Drive",
  outlook: "Outlook",
};

/**
 * The category for an integration type. A type this file does not list is
 * looked up by its label, which is what the API names the category after.
 */
export function integrationToolCategory(
  type: string,
  types: ApiIntegrationType[] = []
): string {
  return INTEGRATION_TOOL_CATEGORIES[type] ?? integrationTypeLabel(type, types);
}

/**
 * Ids of the product's built-in tools, as the API lists them (by category).
 * Empty when the list has none for the type: there is no fallback list here.
 *
 * This is the whole category, whatever access the integration has. Which
 * tools only read is known to the API (`GMAIL_READ_TOOL_IDS` and the like in
 * each `Tools/<Product>Tools/__init__.py`) but `/default-tools` does not send
 * it, nor does `/integration-types`, so the dashboard cannot attach only the
 * read tools for a read-only integration.
 */
export function integrationToolIds(
  type: string,
  defaultTools: ApiDefaultTool[],
  types: ApiIntegrationType[] = []
): string[] {
  const category = integrationToolCategory(type, types);
  return defaultTools.filter((t) => t.category === category).map((t) => t.tool_id);
}
