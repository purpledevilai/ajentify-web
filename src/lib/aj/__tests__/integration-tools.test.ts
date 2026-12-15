import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ApiIntegrationType } from "@/types/api";

const listTypes = vi.fn();
vi.mock("@/lib/api/integrations", () => ({
  integrationsApi: { listTypes: (...a: unknown[]) => listTypes(...a) },
}));

import {
  createIntegrationToolHandlers,
  resolveConnectIntegration,
  type ConnectIntegrationArgs,
} from "../integration-tools";
import { ajIntents, useAjIntentsStore } from "../intents";
import { ApiError } from "@/lib/api/errors";
import { useIntegrationTypesStore } from "@/lib/stores/integrations-store";
import { useOrgStore } from "@/lib/stores/org-store";

const TYPES: ApiIntegrationType[] = [
  { type: "gmail", provider: "google", label: "Gmail", resource: "gmail", access_options: ["read", "write"] },
  { type: "google_calendar", provider: "google", label: "Google Calendar", resource: "calendar", access_options: ["read", "write"] },
  // The API lists write before read here, and offers read only on the last one.
  { type: "outlook", provider: "microsoft", label: "Outlook", resource: "outlook", access_options: ["write", "read"] },
  { type: "google_drive", provider: "google", label: "Google Drive", resource: "drive", access_options: ["read"] },
];

const navigateTo = vi.fn();
const handlers = createIntegrationToolHandlers({ navigateTo });

/** Handlers ignore the SDK's call metadata; this keeps the calls short. */
const ctx = { toolCallId: "call_1", toolName: "connect_integration" as const };
const connect = (args: unknown) =>
  handlers.connect_integration(args as ConnectIntegrationArgs, ctx);

const pendingIntent = () => useAjIntentsStore.getState().connectIntegration;

beforeEach(() => {
  listTypes.mockReset();
  listTypes.mockResolvedValue({ types: TYPES });
  navigateTo.mockReset();
  ajIntents.reset();
  useIntegrationTypesStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
});

describe("connect_integration", () => {
  it("hands the product and access to the Integrations page, goes there and waits for the user", async () => {
    const result = await connect({ type: "gmail", access: ["read"] });

    expect(pendingIntent()).toEqual({ type: "gmail", access: ["read"] });
    expect(navigateTo).toHaveBeenCalledTimes(1);
    expect(navigateTo).toHaveBeenCalledWith("/app/integrations");
    expect(result).toEqual({
      ok: true,
      status: "waiting_for_user",
      user_action: expect.stringContaining('The user clicks "Continue to Google"'),
      then: expect.stringContaining("list_integrations"),
      type: "gmail",
      label: "Gmail",
      provider: "google",
      access: ["read"],
      page: "/app/integrations",
    });
    if (!result.ok || !("status" in result)) throw new Error("expected a waiting result");
    // Says what is already filled in, and that nothing is connected yet.
    expect(result.user_action).toContain("Gmail selected and Read access ticked");
    expect(result.user_action).toContain("Nothing is connected until they do");
  });

  it("records the intent before it navigates, so the page finds it on arrival", async () => {
    let intentAtNavigation: unknown = "not called";
    navigateTo.mockImplementation(() => {
      intentAtNavigation = pendingIntent();
    });
    await connect({ type: "outlook", access: ["write"] });
    expect(intentAtNavigation).toEqual({ type: "outlook", access: ["write"] });
  });

  it.each([
    ["absent", {}],
    ["null", { access: null }],
    ['""', { access: "" }],
    ["an empty list", { access: [] }],
  ])("asks for every access the product offers when access is %s", async (_label, extra) => {
    const result = await connect({ type: "gmail", ...extra });
    expect(result).toMatchObject({ ok: true, access: ["read", "write"] });
    expect(pendingIntent()).toEqual({ type: "gmail", access: ["read", "write"] });
  });

  it("limits 'every access' to what the product offers", async () => {
    const result = await connect({ type: "google_drive", access: null });
    expect(result).toMatchObject({ ok: true, access: ["read"] });
    expect(pendingIntent()).toEqual({ type: "google_drive", access: ["read"] });
  });

  it("puts the access in read, write order whatever order it was given or offered in", async () => {
    expect(await connect({ type: "outlook", access: ["write", "read"] })).toMatchObject({
      access: ["read", "write"],
    });
    expect(await connect({ type: "outlook" })).toMatchObject({ access: ["read", "write"] });
    expect(await connect({ type: "gmail", access: ["Write", " read "] })).toMatchObject({
      access: ["read", "write"],
    });
    // One value sent as a string rather than a list.
    expect(await connect({ type: "gmail", access: "write" })).toMatchObject({ access: ["write"] });
  });

  it("finds a type by its key or its label, in any case", async () => {
    expect(await connect({ type: "Google Calendar" })).toMatchObject({
      ok: true,
      type: "google_calendar",
    });
    expect(await connect({ type: " GMAIL " })).toMatchObject({ ok: true, type: "gmail" });
  });

  it.each([
    ["absent", {}],
    ["null", { type: null }],
    ['""', { type: "" }],
    ["not a string", { type: 7 }],
    ["no arguments at all", undefined],
  ])("refuses a call whose type is %s and lists the valid ones", async (_label, args) => {
    const result = await connect(args);
    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
    if (result.ok) throw new Error("expected a failure");
    expect(result.error).toContain("missing a `type` argument");
    expect(result.error).toContain("gmail (Gmail), google_calendar (Google Calendar), outlook (Outlook)");
    expect(pendingIntent()).toBeNull();
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it("refuses a type the API does not offer and lists the valid ones", async () => {
    const result = await connect({ type: "jira", access: ["read"] });
    expect(result).toEqual({
      ok: false,
      code: "invalid_arguments",
      error:
        "no integration type named 'jira'. Valid types: gmail (Gmail), google_calendar (Google Calendar), outlook (Outlook), google_drive (Google Drive).",
    });
    expect(pendingIntent()).toBeNull();
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it("refuses an access the product does not offer and lists the ones it does", async () => {
    const result = await connect({ type: "google_drive", access: ["read", "write"] });
    expect(result).toEqual({
      ok: false,
      code: "invalid_arguments",
      error:
        "`access` for google_drive can only contain: read. Not valid: write. Pass null for everything Google Drive offers.",
    });

    const unknown = await connect({ type: "gmail", access: ["admin"] });
    expect(unknown).toMatchObject({ ok: false, code: "invalid_arguments" });
    if (unknown.ok) throw new Error("expected a failure");
    expect(unknown.error).toContain("can only contain: read, write. Not valid: admin");

    expect(pendingIntent()).toBeNull();
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it.each([
    ["a number", 3],
    ["an object", { read: true }],
    ["a list with a non-string", ["read", 1]],
  ])("refuses an access that is %s rather than widening it to everything", async (_label, access) => {
    const result = await connect({ type: "gmail", access });
    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
    expect(pendingIntent()).toBeNull();
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it("returns an API failure as { ok: false } and does not throw", async () => {
    listTypes.mockRejectedValue(new ApiError(500, { error: "types are down" }));
    const result = await connect({ type: "gmail" });
    expect(result).toEqual({
      ok: false,
      code: "request_failed",
      error: "could not load the products that can be connected: types are down",
    });
    expect(pendingIntent()).toBeNull();
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it("fails without an active organization", async () => {
    useOrgStore.setState({ activeOrgId: null });
    const result = await connect({ type: "gmail" });
    expect(result).toMatchObject({
      ok: false,
      error: "no organization is active in the dashboard; the user opens one on /app.",
    });
    expect(listTypes).not.toHaveBeenCalled();
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it("does not throw when navigation itself fails", async () => {
    navigateTo.mockImplementation(() => {
      throw new Error("router is gone");
    });
    const result = await connect({ type: "gmail" });
    expect(result).toMatchObject({ ok: false });
    if (result.ok) throw new Error("expected a failure");
    expect(result.error).toContain("router is gone");
    // Nothing is left behind to open the dialog on a later visit.
    expect(pendingIntent()).toBeNull();
  });

  it("carries no credential field and no provider URL in its result", async () => {
    const text = JSON.stringify(await connect({ type: "gmail", access: ["read", "write"] }));
    expect(text).not.toMatch(/token|secret|password|auth_url|https?:\/\//i);
  });
});

describe("resolveConnectIntegration without a required type (the page's own action)", () => {
  const opts = { caller: "open_connect_dialog", typeRequired: false };

  it("allows no product at all", () => {
    expect(resolveConnectIntegration(TYPES, {}, opts)).toEqual({ ok: true, type: null, access: null });
    expect(resolveConnectIntegration(TYPES, { type: null, access: null }, opts)).toEqual({
      ok: true,
      type: null,
      access: null,
    });
    expect(resolveConnectIntegration(TYPES, undefined, opts)).toEqual({ ok: true, type: null, access: null });
  });

  it("checks an access given without a product against read and write", () => {
    expect(resolveConnectIntegration(TYPES, { access: ["write"] }, opts)).toEqual({
      ok: true,
      type: null,
      access: ["write"],
    });
    expect(resolveConnectIntegration(TYPES, { access: ["delete"] }, opts)).toMatchObject({
      ok: false,
      code: "invalid_arguments",
    });
  });

  it("names the caller in its messages", () => {
    const result = resolveConnectIntegration(TYPES, {}, { caller: "some_action", typeRequired: true });
    expect(result).toMatchObject({ ok: false });
    if (result.ok) throw new Error("expected a failure");
    expect(result.error).toContain("some_action is missing a `type` argument");
  });
});

describe("the integrations manifest fragment", () => {
  interface FragmentTool {
    name: string;
    description: string;
    input_schema: {
      type: string;
      properties: Record<string, { type: string | string[]; description: string }>;
      required: string[];
      additionalProperties: boolean;
    };
    is_client_side_tool: boolean;
  }
  // vitest runs from the repo root.
  const fragment = JSON.parse(
    readFileSync(path.join(process.cwd(), "src/lib/aj/manifest/integrations.json"), "utf8")
  ) as { tools: Record<string, FragmentTool>; prompt_reference: string[] };

  it("declares exactly the tools that have a handler", () => {
    expect(Object.keys(fragment.tools).sort()).toEqual(Object.keys(handlers).sort());
  });

  it("follows the manifest's schema rules", () => {
    for (const [id, tool] of Object.entries(fragment.tools)) {
      expect(tool.name, id).toBe(id);
      expect(tool.is_client_side_tool, id).toBe(true);
      expect(tool.description.length, id).toBeGreaterThan(40);
      expect(tool.description, id).toContain("waiting_for_user");
      expect(tool.input_schema.type, id).toBe("object");
      expect(tool.input_schema.additionalProperties, id).toBe(false);
      for (const required of tool.input_schema.required) {
        expect(Object.keys(tool.input_schema.properties), id).toContain(required);
      }
      for (const [name, property] of Object.entries(tool.input_schema.properties)) {
        expect(property.description.length, `${id}.${name}`).toBeGreaterThan(20);
        if (tool.input_schema.required.includes(name)) continue;
        // A model that fills in every argument sends null for the ones it omits.
        expect(property.type, `${id}.${name}`).toContain("null");
      }
    }
  });

  it("declares the arguments the handler reads, and no others", async () => {
    const read = new Set<string>();
    const args = new Proxy(
      { type: "gmail", access: ["read"] },
      {
        get(target, key, receiver) {
          if (typeof key === "string") read.add(key);
          return Reflect.get(target, key, receiver);
        },
      }
    );
    expect(await connect(args)).toMatchObject({ ok: true });
    expect([...read].sort()).toEqual(
      Object.keys(fragment.tools.connect_integration.input_schema.properties).sort()
    );
    expect(fragment.tools.connect_integration.input_schema.required).toEqual(["type"]);
  });

  it("has one prompt reference line per tool", () => {
    expect(fragment.prompt_reference).toHaveLength(Object.keys(fragment.tools).length);
    for (const id of Object.keys(fragment.tools)) {
      expect(fragment.prompt_reference.filter((line) => line.startsWith(`- \`${id}(`))).toHaveLength(1);
    }
  });
});
