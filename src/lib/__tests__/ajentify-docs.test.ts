import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { docsBaseUrl, fetchAjentifyDocs } from "../ajentify-docs";

const ORIGINAL_BASE = process.env.NEXT_PUBLIC_API_BASE_URL;

const fetchMock = vi.fn();

function markdownResponse(body: string, status = 200) {
  return new Response(body, { status, headers: { "Content-Type": "text/markdown" } });
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => markdownResponse("# Docs"));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  process.env.NEXT_PUBLIC_API_BASE_URL = ORIGINAL_BASE;
  vi.unstubAllGlobals();
});

describe("docs host", () => {
  it("reads docs from the API the app is configured against", async () => {
    // vitest.setup.ts pins the base to https://api.test.invalid
    expect(docsBaseUrl()).toBe("https://api.test.invalid");

    const res = await fetchAjentifyDocs("/docs/guides/platform-overview");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.test.invalid/docs/guides/platform-overview");
    expect(init).toMatchObject({ method: "GET", headers: { Accept: "text/markdown" } });
    expect(res).toEqual({
      ok: true,
      path: "/docs/guides/platform-overview",
      markdown: "# Docs",
    });
  });

  it("follows the environment: staging reads staging's docs", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.staging.ajentify.com/";

    await fetchAjentifyDocs("/docs/guides/schedules");

    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://api.staging.ajentify.com/docs/guides/schedules"
    );
  });

  it("reads the env on every call, not once at import", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.one.test";
    await fetchAjentifyDocs("/docs");
    process.env.NEXT_PUBLIC_API_BASE_URL = "https://api.two.test";
    await fetchAjentifyDocs("/docs");

    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      "https://api.one.test/docs",
      "https://api.two.test/docs",
    ]);
  });

  it("keeps a path prefix on the base URL", async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = "https://gateway.test/api";

    const res = await fetchAjentifyDocs("/docs/POST/context");

    expect(fetchMock.mock.calls[0][0]).toBe("https://gateway.test/api/docs/POST/context");
    expect(res.path).toBe("/docs/POST/context");
  });

  it.each([undefined, "", "   "])(
    "falls back to production when no base URL is configured (%j)",
    async (value) => {
      if (value === undefined) delete process.env.NEXT_PUBLIC_API_BASE_URL;
      else process.env.NEXT_PUBLIC_API_BASE_URL = value;

      await fetchAjentifyDocs();

      expect(fetchMock.mock.calls[0][0]).toBe("https://api.ajentify.com/docs");
    }
  );
});

describe("docs path validation", () => {
  it("defaults to the docs index", async () => {
    await fetchAjentifyDocs();
    await fetchAjentifyDocs("   ");
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      "https://api.test.invalid/docs",
      "https://api.test.invalid/docs",
    ]);
  });

  it.each([
    "/agents",
    "docs/guides/schedules",
    "https://evil.test/docs",
    "//evil.test/docs",
  ])("refuses a path that does not start with /docs (%s)", async (path) => {
    const res = await fetchAjentifyDocs(path);
    expect(res).toEqual({ ok: false, error: "path must start with '/docs'" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["/docs/../agents", "/docs/guides/../../api-keys", "/docsfoo", "/docs\\..\\agents"])(
    "refuses a path that resolves outside /docs (%s)",
    async (path) => {
      const res = await fetchAjentifyDocs(path);
      expect(res.ok).toBe(false);
      expect(res.error).toBe("path must resolve under api.test.invalid/docs");
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );

  it("reports a missing page with its status", async () => {
    fetchMock.mockImplementation(async () => markdownResponse("not found", 404));
    const res = await fetchAjentifyDocs("/docs/guides/not-written-yet");
    expect(res).toEqual({ ok: false, status: 404, error: "HTTP 404" });
  });

  it("reports a network failure instead of throwing", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    const res = await fetchAjentifyDocs("/docs");
    expect(res).toEqual({ ok: false, error: "offline" });
  });
});
