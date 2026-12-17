import { describe, it, expect } from "vitest";
import {
  DEFAULT_TOOL_CATEGORY_ORDER,
  TOOL_CATEGORY_COPY,
} from "../default-tool-categories";

const INTEGRATION_BACKED = [
  "Gmail",
  "Google Calendar",
  "Google Sheets",
  "Google Docs",
  "Google Drive",
  "Outlook",
] as const;

describe("default tool categories", () => {
  it("keeps the provider block in order (the picker drops categories that are not listed)", () => {
    const start = DEFAULT_TOOL_CATEGORY_ORDER.indexOf("Gmail");
    expect(DEFAULT_TOOL_CATEGORY_ORDER.slice(start, start + 7)).toEqual([
      ...INTEGRATION_BACKED,
      "Google Maps",
    ]);
  });

  it("has copy for every category", () => {
    for (const category of DEFAULT_TOOL_CATEGORY_ORDER) {
      expect(TOOL_CATEGORY_COPY[category].description.length).toBeGreaterThan(0);
    }
  });

  it("lists every category once", () => {
    expect(new Set(DEFAULT_TOOL_CATEGORY_ORDER).size).toBe(
      DEFAULT_TOOL_CATEGORY_ORDER.length
    );
  });

  it("lists Conversations directly after Agents, under the API's exact category name", () => {
    const agents = DEFAULT_TOOL_CATEGORY_ORDER.indexOf("Agents");
    expect(agents).toBeGreaterThanOrEqual(0);
    expect(DEFAULT_TOOL_CATEGORY_ORDER[agents + 1]).toBe("Conversations");
  });

  it("Conversations copy names both tools, who the same person is, who has nothing to list, and the prompt hint", () => {
    const { title, description } = TOOL_CATEGORY_COPY.Conversations;
    expect(title).toBeTruthy();
    expect(description).toContain("list_conversations");
    expect(description).toContain("read_conversation");
    expect(description).toContain('"full"');
    expect(description).toContain("signed-in user");
    expect(description).toContain("client_id");
    expect(description).toContain("Anonymous visitors and phone callers");
    expect(description).toContain("in its prompt when to look back");
  });

  it("has no entry or copy for the removed Events and Memory tools", () => {
    const categories: readonly string[] = DEFAULT_TOOL_CATEGORY_ORDER;
    expect(categories).not.toContain("Events");
    expect(categories).not.toContain("Memory");
    expect(TOOL_CATEGORY_COPY).not.toHaveProperty("Events");
    expect(TOOL_CATEGORY_COPY).not.toHaveProperty("Memory");
    expect(JSON.stringify(TOOL_CATEGORY_COPY)).not.toMatch(
      /pass_event|\b(append|read|write|delete)_memory\b|view_memory_shape|open_memory_window/
    );
  });

  it.each(INTEGRATION_BACKED)(
    "%s copy points at the Integrations page, the integration id and its access",
    (category) => {
      const { description } = TOOL_CATEGORY_COPY[category];
      expect(description).toContain("/app/integrations");
      expect(description).toContain("integration id in the agent's prompt");
      expect(description).toContain("read / write access limits");
    }
  );
});
