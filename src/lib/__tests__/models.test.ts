import { describe, it, expect } from "vitest";
import { selectableModels } from "@/lib/models";

const models = [
  { model: "live-a" },
  { model: "dead", is_decommissioned: true },
  { model: "live-b", is_decommissioned: false },
];

describe("selectableModels", () => {
  it("leaves out decommissioned models", () => {
    expect(selectableModels(models).map((m) => m.model)).toEqual(["live-a", "live-b"]);
    expect(selectableModels(models, null).map((m) => m.model)).toEqual(["live-a", "live-b"]);
    expect(selectableModels(models, "live-a").map((m) => m.model)).toEqual(["live-a", "live-b"]);
  });

  it("keeps a decommissioned model when it is the current value, in its place", () => {
    expect(selectableModels(models, "dead").map((m) => m.model)).toEqual(["live-a", "dead", "live-b"]);
  });

  it("does not change the list it was given", () => {
    const before = [...models];
    selectableModels(models, "dead");
    expect(models).toEqual(before);
  });
});
