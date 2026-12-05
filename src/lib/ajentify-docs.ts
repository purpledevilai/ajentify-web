/** Used only when the app has no API base URL configured. */
const FALLBACK_DOCS_HOST = "https://api.ajentify.com";

const DOCS_ROOT = "/docs";

/**
 * The API the docs are read from: the same one the app talks to
 * (`NEXT_PUBLIC_API_BASE_URL`), so Aj on staging reads staging's docs and a
 * guide is readable as soon as it is deployed to that environment. Read per
 * call, like `lib/api/client.ts`, and without a trailing slash.
 */
export function docsBaseUrl(): string {
  const configured = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "")
    .trim()
    .replace(/\/+$/, "");
  return configured || FALLBACK_DOCS_HOST;
}

/**
 * Fetch a docs page from the Ajentify API as markdown for the `view_docs`
 * client-side tool.
 *
 * The docs server returns markdown when the request's Accept header does not
 * indicate HTML. We deliberately constrain the path to anything under `/docs`
 * so the tool can't be coerced into fetching arbitrary API endpoints (which
 * would require auth headers we don't want to expose anyway). The check runs
 * on the resolved URL as well, so `/docs/../agents` is refused too.
 */
export async function fetchAjentifyDocs(rawPath?: string): Promise<{
  ok: boolean;
  path?: string;
  markdown?: string;
  status?: number;
  error?: string;
}> {
  const path = (rawPath ?? DOCS_ROOT).trim() || DOCS_ROOT;

  if (!path.startsWith(DOCS_ROOT)) {
    return { ok: false, error: "path must start with '/docs'" };
  }

  let base: URL;
  let url: URL;
  let prefix: string;
  try {
    base = new URL(docsBaseUrl());
    // A base URL may carry a path prefix; docs live under it.
    prefix = base.pathname.replace(/\/+$/, "");
    url = new URL(`${base.origin}${prefix}${path}`);
  } catch {
    return { ok: false, error: `invalid path: ${path}` };
  }
  const docsRoot = `${prefix}${DOCS_ROOT}`;
  if (
    url.origin !== base.origin ||
    (url.pathname !== docsRoot && !url.pathname.startsWith(`${docsRoot}/`))
  ) {
    return { ok: false, error: `path must resolve under ${base.host}${docsRoot}` };
  }

  let res: Response;
  try {
    res = await fetch(url.toString(), {
      method: "GET",
      headers: { Accept: "text/markdown" },
    });
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }

  if (!res.ok) {
    return { ok: false, status: res.status, error: `HTTP ${res.status}` };
  }
  return {
    ok: true,
    path: url.pathname.slice(prefix.length),
    markdown: await res.text(),
  };
}
