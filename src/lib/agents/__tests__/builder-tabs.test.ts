import { describe, it, expect } from "vitest";
import {
  AGENT_BUILDER_TABS,
  AGENT_BUILDER_TAB_IDS,
  DEFAULT_AGENT_BUILDER_TAB,
  agentBuilderTabFromSearch,
  isAgentBuilderTabId,
  searchWithAgentBuilderTab,
} from "../builder-tabs";

describe("agent builder tabs", () => {
  it("lists the tabs in the order they are shown, with unique ids", () => {
    expect(AGENT_BUILDER_TABS.map((t) => t.id)).toEqual([
      "models",
      "prompt",
      "tools",
      "filesystems",
      "schedules",
      "phone-numbers",
      "mcp",
      "settings",
    ]);
    expect(AGENT_BUILDER_TAB_IDS).toEqual(AGENT_BUILDER_TABS.map((t) => t.id));
    expect(new Set(AGENT_BUILDER_TAB_IDS).size).toBe(AGENT_BUILDER_TABS.length);
    expect(DEFAULT_AGENT_BUILDER_TAB).toBe("models");
  });

  it("knows a tab id from anything else", () => {
    expect(isAgentBuilderTabId("phone-numbers")).toBe(true);
    for (const value of ["Models", "phone_numbers", "", null, undefined, 3]) {
      expect(isAgentBuilderTabId(value)).toBe(false);
    }
  });

  it("reads the tab from a search string, with or without the question mark", () => {
    expect(agentBuilderTabFromSearch("?tab=tools")).toBe("tools");
    expect(agentBuilderTabFromSearch("tab=mcp&from=stage")).toBe("mcp");
    expect(agentBuilderTabFromSearch("?from=stage&tab=phone-numbers")).toBe("phone-numbers");
  });

  it("falls back to the first tab when the search names none, or one that does not exist", () => {
    for (const search of ["", "?", "?from=stage", "?tab=", "?tab=billing", "?tab=TOOLS"]) {
      expect(agentBuilderTabFromSearch(search)).toBe("models");
    }
  });

  it("writes the tab into a search string and keeps the other parameters", () => {
    expect(searchWithAgentBuilderTab("", "tools")).toBe("?tab=tools");
    expect(searchWithAgentBuilderTab("?from=stage", "tools")).toBe("?from=stage&tab=tools");
    expect(searchWithAgentBuilderTab("?tab=tools&from=stage", "mcp")).toBe("?tab=mcp&from=stage");
  });

  it("writes the first tab as no parameter at all", () => {
    expect(searchWithAgentBuilderTab("?tab=tools", "models")).toBe("");
    expect(searchWithAgentBuilderTab("?tab=tools&from=stage", "models")).toBe("?from=stage");
    expect(searchWithAgentBuilderTab("", "models")).toBe("");
  });

  it("round-trips every tab", () => {
    for (const id of AGENT_BUILDER_TAB_IDS) {
      expect(agentBuilderTabFromSearch(searchWithAgentBuilderTab("?x=1", id))).toBe(id);
    }
  });
});
