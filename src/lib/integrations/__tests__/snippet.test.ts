import { describe, it, expect } from "vitest";
import {
  INTEGRATION_TOOL_CATEGORIES,
  attachIntegrationToPrompt,
  buildIntegrationSnippet,
  detachIntegrationFromPrompt,
  integrationToolCategory,
  integrationToolIds,
  isIntegrationSnippet,
  isReadOnlyAccess,
  promptMentionsIntegration,
  referencedIntegrationIds,
  type SnippetIntegration,
} from "../snippet";
import {
  DEFAULT_TOOL_CATEGORY_ORDER,
  TOOL_CATEGORY_COPY,
} from "@/lib/constants/default-tool-categories";
import type { ApiDefaultTool, ApiIntegrationType } from "@/types/api";

const GMAIL: SnippetIntegration = {
  integration_id: "4a926872-2bef-426e-b2f7-721610a761df",
  type: "gmail",
  account: "jane@example.com",
  access: ["read", "write"],
};
const CALENDAR: SnippetIntegration = {
  integration_id: "11111111-2222-3333-4444-555555555555",
  type: "google_calendar",
  account: "jane@example.com",
  access: ["read"],
};

describe("integration prompt snippet", () => {
  it("builds one paragraph with the id, the product, the account and the access", () => {
    const s = buildIntegrationSnippet(GMAIL, "Gmail");
    expect(s).toBe(
      "You have a connected Gmail account, jane@example.com " +
        "(integration_id `4a926872-2bef-426e-b2f7-721610a761df`) with read and write access. " +
        "Pass this integration_id to every Gmail tool you call."
    );
    expect(s).not.toContain("\n");
  });

  it("tells a read-only agent not to call the tools that write", () => {
    expect(buildIntegrationSnippet(CALENDAR, "Google Calendar")).toBe(
      "You have a connected Google Calendar account, jane@example.com " +
        "(integration_id `11111111-2222-3333-4444-555555555555`) with read access only. " +
        "Pass this integration_id to every Google Calendar tool you call. " +
        "Do not call Google Calendar tools that create, change, send or delete: this account does not allow them."
    );
    expect(isReadOnlyAccess(["read"])).toBe(true);
    expect(isReadOnlyAccess(["read", "write"])).toBe(false);
    expect(isReadOnlyAccess([])).toBe(false);
  });

  it("leaves out what the integration does not have, and stays on one line", () => {
    // A type without access levels and without an account email.
    expect(
      buildIntegrationSnippet(
        { integration_id: "int_jira_1", type: "jira", account: null, access: [] },
        "Jira"
      )
    ).toBe(
      "You have a connected Jira account (integration_id `int_jira_1`). " +
        "Pass this integration_id to every Jira tool you call."
    );
    // The API lists access in no fixed order.
    expect(buildIntegrationSnippet({ ...GMAIL, access: ["write", "read"] }, "Gmail")).toContain(
      "with read and write access."
    );
    expect(
      buildIntegrationSnippet({ ...GMAIL, account: "jane@example.com\n  (work)" }, "Gmail")
    ).not.toContain("\n");
  });

  it("attaches with exactly one blank line before, and is idempotent", () => {
    const once = attachIntegrationToPrompt("You are helpful.\n\n\n", GMAIL, "Gmail");
    expect(once).toBe(`You are helpful.\n\n${buildIntegrationSnippet(GMAIL, "Gmail")}`);
    expect(attachIntegrationToPrompt(once, GMAIL, "Gmail")).toBe(once);
    expect(attachIntegrationToPrompt("", GMAIL, "Gmail")).toBe(
      buildIntegrationSnippet(GMAIL, "Gmail")
    );
  });

  it("adds no paragraph to a prompt that already gives the id in the user's own words", () => {
    const byHand = `Read the support inbox with integration ${GMAIL.integration_id} every morning.`;
    expect(attachIntegrationToPrompt(byHand, GMAIL, "Gmail")).toBe(byHand);
  });

  it("recognises mentions, and lists known ids in the order they first appear", () => {
    const prompt = `Intro.\n\nCalendar: ${CALENDAR.integration_id}. Mail: ${GMAIL.integration_id}, again ${CALENDAR.integration_id}.`;
    expect(promptMentionsIntegration(prompt, GMAIL.integration_id)).toBe(true);
    expect(promptMentionsIntegration(prompt, "int_other")).toBe(false);
    expect(promptMentionsIntegration(prompt, "")).toBe(false);
    expect(
      referencedIntegrationIds(prompt, [GMAIL.integration_id, "int_other", CALENDAR.integration_id])
    ).toEqual([CALENDAR.integration_id, GMAIL.integration_id]);
    expect(referencedIntegrationIds("nothing here", [GMAIL.integration_id])).toEqual([]);
    expect(referencedIntegrationIds(prompt, [])).toEqual([]);
  });

  it("recognises its own paragraph, for that integration only", () => {
    const s = buildIntegrationSnippet(GMAIL, "Gmail");
    expect(isIntegrationSnippet(s, GMAIL.integration_id)).toBe(true);
    expect(isIntegrationSnippet(`  ${s} Only read the Support label.`, GMAIL.integration_id)).toBe(true);
    expect(isIntegrationSnippet(s, CALENDAR.integration_id)).toBe(false);
    expect(
      isIntegrationSnippet(`Use integration ${GMAIL.integration_id} for mail.`, GMAIL.integration_id)
    ).toBe(false);
  });

  it("detaches by removing its paragraph and leaves the rest of the prompt as it was", () => {
    const base = "You are helpful.\n\n\nBe concise.\n \nNever guess.";
    const attached = attachIntegrationToPrompt(base, GMAIL, "Gmail");
    expect(detachIntegrationFromPrompt(attached, GMAIL.integration_id)).toEqual({
      prompt: base,
      removed: 1,
      stillMentioned: false,
    });

    // The other integration's paragraph survives, wherever the removed one sat.
    const two = attachIntegrationToPrompt(attached, CALENDAR, "Google Calendar");
    const withoutGmail = detachIntegrationFromPrompt(two, GMAIL.integration_id);
    expect(withoutGmail.prompt).toBe(
      `${base}\n\n${buildIntegrationSnippet(CALENDAR, "Google Calendar")}`
    );
    expect(detachIntegrationFromPrompt(two, CALENDAR.integration_id).prompt).toBe(attached);

    // First paragraph, middle paragraph, only paragraph.
    const s = buildIntegrationSnippet(GMAIL, "Gmail");
    expect(detachIntegrationFromPrompt(`${s}\n\nBe concise.`, GMAIL.integration_id).prompt).toBe(
      "Be concise."
    );
    expect(
      detachIntegrationFromPrompt(`Intro.\n\n${s}\n\nBe concise.`, GMAIL.integration_id).prompt
    ).toBe("Intro.\n\nBe concise.");
    expect(detachIntegrationFromPrompt(s, GMAIL.integration_id).prompt).toBe("");
  });

  it("changes nothing when the prompt does not mention the integration", () => {
    const base = "You are helpful.\n\n\nBe concise.";
    expect(detachIntegrationFromPrompt(base, GMAIL.integration_id)).toEqual({
      prompt: base,
      removed: 0,
      stillMentioned: false,
    });
  });

  it("keeps a paragraph the user wrote, and says the id is still there", () => {
    const byHand = `You triage mail.\n\nUse integration ${GMAIL.integration_id} for the support inbox. Never reply to invoices.`;
    expect(detachIntegrationFromPrompt(byHand, GMAIL.integration_id)).toEqual({
      prompt: byHand,
      removed: 0,
      stillMentioned: true,
    });

    // Its own paragraph goes; the user's mention of the same id stays.
    const both = `${byHand}\n\n${buildIntegrationSnippet(GMAIL, "Gmail")}`;
    expect(detachIntegrationFromPrompt(both, GMAIL.integration_id)).toEqual({
      prompt: byHand,
      removed: 1,
      stillMentioned: true,
    });
  });
});

describe("integration tools", () => {
  const tool = (tool_id: string, category: string): ApiDefaultTool => ({
    tool_id,
    name: tool_id,
    parameters: {},
    category,
  });
  const DEFAULT_TOOLS = [
    tool("get_time", "Utility"),
    tool("list_emails", "Gmail"),
    tool("send_email", "Gmail"),
    tool("list_calendar_events", "Google Calendar"),
    tool("list_outlook_messages", "Outlook"),
    tool("search_tickets", "Zendesk"),
  ];
  const TYPES: ApiIntegrationType[] = [
    { type: "gmail", provider: "google", label: "Gmail", resource: "gmail", access_options: ["read", "write"] },
    { type: "zendesk", provider: "zendesk", label: "Zendesk", resource: "zendesk", access_options: ["read"] },
  ];

  it("maps every integration type to a category the dashboard knows as integration-backed", () => {
    expect(Object.keys(INTEGRATION_TOOL_CATEGORIES)).toEqual([
      "gmail",
      "google_calendar",
      "google_sheets",
      "google_docs",
      "google_drive",
      "outlook",
    ]);
    for (const category of Object.values(INTEGRATION_TOOL_CATEGORIES)) {
      expect(DEFAULT_TOOL_CATEGORY_ORDER).toContain(category);
      expect(TOOL_CATEGORY_COPY[category].description).toContain(
        "integration id in the agent's prompt"
      );
    }
  });

  it("takes the product's tools from the API's list, by category", () => {
    expect(integrationToolIds("gmail", DEFAULT_TOOLS)).toEqual(["list_emails", "send_email"]);
    expect(integrationToolIds("google_calendar", DEFAULT_TOOLS)).toEqual(["list_calendar_events"]);
    expect(integrationToolIds("outlook", DEFAULT_TOOLS)).toEqual(["list_outlook_messages"]);
    // Nothing listed for the product, or nothing loaded: no made-up ids.
    expect(integrationToolIds("google_drive", DEFAULT_TOOLS)).toEqual([]);
    expect(integrationToolIds("gmail", [])).toEqual([]);
  });

  it("finds the category of a type it does not list by the type's label", () => {
    expect(integrationToolCategory("gmail")).toBe("Gmail");
    expect(integrationToolCategory("zendesk", TYPES)).toBe("Zendesk");
    expect(integrationToolIds("zendesk", DEFAULT_TOOLS, TYPES)).toEqual(["search_tickets"]);
    expect(integrationToolIds("jira", DEFAULT_TOOLS, TYPES)).toEqual([]);
  });
});
