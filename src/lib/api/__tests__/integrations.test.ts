import { describe, it, expect, vi, beforeEach } from "vitest";
import { configureApiClient, __resetApiClientForTests } from "../client";
import { integrationsApi } from "../integrations";
import { ApiError } from "../errors";
import type { ApiIntegration } from "@/types/api";

interface Captured {
  url: URL;
  method: string;
  body: unknown;
}

let captured: Captured[];

function mockFetch(
  respond: (c: Captured) => { status?: number; json?: unknown } = () => ({})
) {
  captured = [];
  globalThis.fetch = vi.fn(async (url: unknown, init?: RequestInit) => {
    const c: Captured = {
      url: new URL(String(url)),
      method: init?.method ?? "GET",
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    captured.push(c);
    const r = respond(c);
    return new Response(
      r.json !== undefined ? JSON.stringify(r.json) : JSON.stringify({}),
      { status: r.status ?? 200 }
    );
  }) as unknown as typeof fetch;
}

const INTEGRATION: ApiIntegration = {
  integration_id: "int_1",
  org_id: "o1",
  type: "gmail",
  provider: "google",
  account: "jane@example.com",
  granted_scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
  access: ["read"],
  status: "active",
  created_at: 1,
  updated_at: 2,
};

beforeEach(() => {
  __resetApiClientForTests();
  configureApiClient({
    getAccessToken: () => "tok",
    setAccessToken: () => {},
    onAuthFailure: () => {},
  });
});

describe("integrationsApi", () => {
  it("listTypes GETs /integration-types", async () => {
    const types = [
      {
        type: "gmail",
        provider: "google",
        label: "Gmail",
        resource: "gmail",
        access_options: ["read", "write"],
      },
    ];
    mockFetch(() => ({ json: { types } }));
    const res = await integrationsApi.listTypes();
    expect(captured).toHaveLength(1);
    expect(captured[0].method).toBe("GET");
    expect(captured[0].url.pathname).toBe("/integration-types");
    expect(captured[0].url.search).toBe("");
    expect(res.types).toEqual(types);
  });

  it("authUrl POSTs the type, access and org to /integration/auth-url", async () => {
    mockFetch(() => ({ json: { auth_url: "https://accounts.google.com/o/oauth2/v2/auth?x=1" } }));
    const res = await integrationsApi.authUrl({
      type: "google_sheets",
      access: ["read", "write"],
      org_id: "o1",
    });
    expect(captured[0].method).toBe("POST");
    expect(captured[0].url.pathname).toBe("/integration/auth-url");
    expect(captured[0].body).toEqual({
      type: "google_sheets",
      access: ["read", "write"],
      org_id: "o1",
    });
    expect(res.auth_url).toBe("https://accounts.google.com/o/oauth2/v2/auth?x=1");
  });

  it("authUrl leaves org_id out of the body when it is not given", async () => {
    mockFetch(() => ({ json: { auth_url: "https://login.example/x" } }));
    await integrationsApi.authUrl({ type: "outlook", access: ["read"] });
    expect(captured[0].body).toEqual({ type: "outlook", access: ["read"] });
  });

  it("authCode POSTs exactly {code, state} to /integration/auth-code and returns the integration", async () => {
    mockFetch(() => ({ json: INTEGRATION }));
    const res = await integrationsApi.authCode({ code: "c0de", state: "opaque.state" });
    expect(captured[0].method).toBe("POST");
    expect(captured[0].url.pathname).toBe("/integration/auth-code");
    expect(captured[0].body).toEqual({ code: "c0de", state: "opaque.state" });
    expect(res).toEqual(INTEGRATION);
  });

  it("list sends org_id and type as query params, and only the ones given", async () => {
    mockFetch(() => ({ json: { integrations: [INTEGRATION] } }));
    const res = await integrationsApi.list("o1", "gmail");
    expect(captured[0].method).toBe("GET");
    expect(captured[0].url.pathname).toBe("/integrations");
    expect(captured[0].url.searchParams.get("org_id")).toBe("o1");
    expect(captured[0].url.searchParams.get("type")).toBe("gmail");
    expect(res.integrations).toEqual([INTEGRATION]);

    mockFetch(() => ({ json: { integrations: [] } }));
    await integrationsApi.list("o1");
    expect(captured[0].url.search).toBe("?org_id=o1");

    mockFetch(() => ({ json: { integrations: [] } }));
    await integrationsApi.list();
    expect(captured[0].url.search).toBe("");
  });

  it("get and delete address /integration/{id}", async () => {
    mockFetch(() => ({ json: INTEGRATION }));
    expect(await integrationsApi.get("int_1")).toEqual(INTEGRATION);
    expect(captured[0].method).toBe("GET");
    expect(captured[0].url.pathname).toBe("/integration/int_1");

    mockFetch();
    await integrationsApi.delete("int_1");
    expect(captured[0].method).toBe("DELETE");
    expect(captured[0].url.pathname).toBe("/integration/int_1");
    expect(captured[0].body).toBeUndefined();
  });

  it("no longer offers create or update", () => {
    expect(Object.keys(integrationsApi).sort()).toEqual([
      "authCode",
      "authUrl",
      "delete",
      "get",
      "list",
      "listTypes",
    ]);
  });

  it("surfaces API failures as ApiError with the message body", async () => {
    mockFetch(() => ({ status: 400, json: { error: "state expired" } }));
    const err = await integrationsApi
      .authCode({ code: "c", state: "s" })
      .catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(400);
    expect(((err as ApiError).body as { error: string }).error).toBe("state expired");
  });
});
