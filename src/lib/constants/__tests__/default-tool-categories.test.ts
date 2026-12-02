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
