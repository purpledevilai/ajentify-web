import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";

/**
 * Keeps Aj's system prompt (`prompts/aj.md`) in step with the dashboard.
 * The prompt is deployed separately from the web app, so nothing else fails
 * when a page is added and the prompt is not told about it.
 */

// vitest runs from the repo root.
const ROOT = process.cwd();
const prompt = readFileSync(path.join(ROOT, "prompts/aj.md"), "utf8");

/** The text of one top-level (`# `) section, without its heading line. */
function section(heading: string): string {
  const start = prompt.indexOf(`# ${heading}\n`);
  if (start === -1) throw new Error(`prompts/aj.md has no "# ${heading}" section`);
  const body = prompt.slice(start + heading.length + 3);
  const next = body.search(/^# /m);
  return next === -1 ? body : body.slice(0, next);
}

// --- Routes --------------------------------------------------------------------

const DASHBOARD_APP_DIR = path.join(ROOT, "src/app/(dashboard)/app");

/**
 * Every dashboard route, derived from the file tree: one per `page.tsx`
 * under `src/app/(dashboard)/app`. Route groups `(name)` add no URL segment
 * and dynamic segments `[param]` are written `{param}`, as in the prompt.
 */
function dashboardRoutes(dir: string = DASHBOARD_APP_DIR, segments: string[] = ["app"]): string[] {
  const routes: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile() && /^page\.(tsx|ts|jsx|js)$/.test(entry.name)) {
      routes.push(`/${segments.join("/")}`);
    }
    if (!entry.isDirectory()) continue;
    // Private folders and colocated tests are not routable.
    if (entry.name.startsWith("_")) continue;
    const isGroup = /^\(.+\)$/.test(entry.name);
    const segment = entry.name.replace(/^\[(.+)\]$/, "{$1}");
    routes.push(
      ...dashboardRoutes(path.join(dir, entry.name), isGroup ? segments : [...segments, segment])
    );
  }
  return routes;
}

/**
 * OAuth providers redirect the browser to these pages, which finish the
 * exchange and move on. Nobody navigates to them, so Aj is not told of them.
 */
function isOAuthCallbackLanding(route: string): boolean {
  return route.endsWith("/callback");
}

/** Routes in the prompt's route list: lines of the form "- `/app/...`: purpose". */
function promptRoutes(): Array<{ route: string; purpose: string }> {
  return section("Dashboard routes")
    .split("\n")
    .filter((line) => line.startsWith("- "))
    .map((line) => {
      const m = line.match(/^- `(\/app[^`\s]*)`: (.+)$/);
      if (!m) throw new Error(`route list line is not "- \`/app/...\`: purpose": ${line}`);
      return { route: m[1], purpose: m[2].trim() };
    });
}

describe("Aj prompt route list", () => {
  const existing = dashboardRoutes().filter((r) => !isOAuthCallbackLanding(r)).sort();
  const listed = promptRoutes();
  const listedRoutes = listed.map((r) => r.route).sort();

  it("finds the dashboard's routes in the file tree", () => {
    // Guards the derivation itself: a moved app directory must not make the
    // comparison below pass on two empty lists.
    expect(existing).toContain("/app");
    expect(existing).toContain("/app/agents/{agent_id}");
    expect(existing.length).toBeGreaterThan(15);
    expect(dashboardRoutes().filter(isOAuthCallbackLanding).sort()).toEqual([
      "/app/integrations/callback",
      "/app/mcp/callback",
    ]);
  });

  it("lists every dashboard page", () => {
    expect(existing.filter((r) => !listedRoutes.includes(r))).toEqual([]);
  });

  it("lists no route that does not exist", () => {
    expect(listedRoutes.filter((r) => !existing.includes(r))).toEqual([]);
  });

  it("lists each route once, with a purpose", () => {
    expect(new Set(listedRoutes).size).toBe(listedRoutes.length);
    for (const { route, purpose } of listed) {
      expect(purpose.length, route).toBeGreaterThan(5);
    }
  });

  it("does not carry per-page action lists (get_page_actions is the source of truth)", () => {
    const routes = section("Dashboard routes");
    expect(routes).toContain("get_page_actions");
    // Action keys are snake_case words in backticks; the route lines have none.
    const routeLines = routes.split("\n").filter((line) => line.startsWith("- "));
    for (const line of routeLines) {
      expect(line.replace(/^- `[^`]+`/, "")).not.toMatch(/`/);
    }
  });

  it("only refers to /app routes that exist, anywhere in the prompt", () => {
    const mentioned = [...prompt.matchAll(/`(\/app(?:\/[^`\s]*)?)`/g)].map((m) => m[1]);
    expect(mentioned.length).toBeGreaterThan(0);
    expect(mentioned.filter((r) => !existing.includes(r))).toEqual([]);
  });
});

// --- Guides and docs -------------------------------------------------------------

/** The guide paths agreed with the API docs (`ajentify-api/docs/guides/`). */
const CONTRACTED_GUIDES = [
  "/docs/guides/platform-overview",
  "/docs/guides/mcp-connections",
  "/docs/guides/integrations",
  "/docs/guides/phone-numbers",
  "/docs/guides/filesystems",
  "/docs/guides/schedules",
  "/docs/guides/built-in-tools",
  "/docs/guides/sub-agents",
  "/docs/guides/approval-emails",
];

describe("Aj prompt playbooks", () => {
  it("points only at the contracted guides, and at all nine", () => {
    const mentioned = [...new Set(prompt.match(/\/docs\/guides[^\s`)"']*/g) ?? [])].sort();
    expect(mentioned).toEqual([...CONTRACTED_GUIDES].sort());
  });

  it("indexes every guide in the playbook section", () => {
    const playbooks = section("Playbooks");
    for (const guide of CONTRACTED_GUIDES) {
      expect(playbooks).toContain(`\`${guide}\``);
    }
    expect(playbooks).toContain("view_docs");
  });

  it("writes docs paths the way view_docs takes them", () => {
    const paths = [...prompt.matchAll(/`(\/docs[^`\s]*)`/g)].map((m) => m[1]);
    expect(paths.length).toBeGreaterThan(CONTRACTED_GUIDES.length);
    for (const p of paths) {
      // The docs server appends ".md" itself; the manifest schema is the one
      // route with an extension.
      if (p !== "/docs/manifest-schema.json") expect(p).not.toMatch(/\.[a-z]+$/);
      expect(p).not.toMatch(/\/$/);
    }
  });

  it("tells Aj to read the manifest schema before writing a manifest", () => {
    expect(section("Playbooks")).toContain("`/docs/manifest-schema.json`");
  });
});

// --- Content ---------------------------------------------------------------------

describe("Aj prompt content", () => {
  it.each(["pass_event", "read_memory", "open_memory_window"])(
    "does not mention %s, which was removed from the platform",
    (name) => {
      expect(prompt).not.toContain(name);
    }
  );

  it("does not mention Jira, which is not an integration type", () => {
    expect(prompt).not.toMatch(/jira/i);
  });

  it("does not mention any of the removed JSON-document memory tools", () => {
    expect(prompt).not.toMatch(/\b(append|write|delete|read)_memory\b|view_memory_shape/);
  });

  it("has the sections the design calls for", () => {
    for (const heading of [
      "How you work",
      "The platform",
      "Dashboard routes",
      "Playbooks",
      "Making changes",
      "Your tools",
    ]) {
      expect(() => section(heading)).not.toThrow();
    }
  });

  it("covers every platform concept", () => {
    const platform = section("The platform");
    for (const concept of [
      "Organizations",
      "Agents",
      "Contexts",
      "Tools",
      "MCP connections",
      "Integrations",
      "Filesystems",
      "Schedules",
      "Phone numbers",
      "Stages and manifests",
      "SREs",
      "API keys",
      "Billing and usage",
    ]) {
      expect(platform).toContain(`**${concept}.**`);
    }
  });

  it("says how to improve an agent from its real conversations", () => {
    const entry = section("Playbooks")
      .split("\n")
      .find((line) => line.startsWith("- Improve an agent from its real conversations"));
    expect(entry).toBeDefined();
    // Find, then read; then what to look for and how to change the prompt.
    expect(entry!.indexOf("`list_contexts`")).toBeGreaterThan(-1);
    expect(entry!.indexOf("`read_context`")).toBeGreaterThan(entry!.indexOf("`list_contexts`"));
    for (const part of ["went badly", "used a tool wrongly", "small targeted edits", "what you changed and why"]) {
      expect(entry, part).toContain(part);
    }
  });

  it("says that work inside the user's Google or Microsoft account is a helper agent's, not Aj's", () => {
    const entry = section("Playbooks")
      .split("\n")
      .find((line) => line.startsWith("- Set up something inside the user's Google or Microsoft account"));
    expect(entry).toBeDefined();
    for (const part of [
      // What Aj tells the user, and why it is so.
      "you cannot do this yourself",
      "You have no access to the user's Google or Microsoft data, by design",
      "only an agent in the user's own organization",
      "an integration the user approved",
      "Say so plainly",
      // What Aj does instead.
      "a helper agent for the job, separate from the agent the user is building",
      "`connect_integration`",
      "`integration_id`",
      "The user starts it on `/app/chat`",
      "`read_context`",
      "they can delete the helper",
    ]) {
      expect(entry, part).toContain(part);
    }
  });

  it("tells Aj that conversation contents are the user's customers' words", () => {
    expect(section("Your tools")).toMatch(
      /words of the user's customers: quote it sparingly, and never copy it into a prompt verbatim with personal details/
    );
  });

  it("tells Aj what each page-reading tool is for and when to call it", () => {
    const how = section("How you work");
    for (const part of [
      "`get_page_state` shows you what is on the page",
      "`get_page_actions` lists what that page lets you do",
      // State: often. Actions: once per page.
      "Call `get_page_state` after navigating, before answering a question about the page, and after an action to check its result.",
      "Call `get_page_actions` once per page, before your first `do_page_action` there",
      "again only after navigating to a different page or when an action is rejected as unknown",
      "calling both every time wastes its context",
    ]) {
      expect(how, part).toContain(part);
    }
    expect(section("Making changes")).toContain("`get_page_actions`");
  });

  it("tells Aj to act itself and to leave the user only the steps that are theirs", () => {
    const making = section("Making changes");
    for (const part of [
      // The tools that work from any page come before navigating to a form.
      "`create_filesystem`",
      "use it rather than navigating to a page and its form",
      // What only the user does.
      "typing a secret",
      "approving at another company",
      "confirming a deletion or a revocation",
      "spending money",
      "choosing files on their computer",
      "never open a form empty when you know what goes in it",
      // What a hand-over result means, and how to pick the work up again.
      '`status: "waiting_for_user"` means nothing is finished yet',
      "check with what `then` names before you carry on",
      "`open_dialog`",
      "Never ask the user to paste a password, token or key into this chat",
    ]) {
      expect(making, part).toContain(part);
    }
    expect(section("How you work")).toContain(
      "A further set of tools creates and changes things in the organization from any page"
    );
  });

  it("tells Aj that the guides are written for a person at the dashboard", () => {
    expect(section("Playbooks")).toContain(
      "where you have a tool or a page action for a step, do it yourself instead of sending the user to the button"
    );
  });

  it("no longer tells Aj to call get_page_data, a tool it does not have", () => {
    // The one mention left is advice for the user's own agents (below).
    for (const heading of ["How you work", "Dashboard routes", "Playbooks", "Making changes", "Your tools"]) {
      expect(section(heading), heading).not.toContain("get_page_data");
    }
    expect(prompt.match(/get_page_data/g)).toHaveLength(1);
  });

  it("describes the Web Chat tools to people embedding a chat as the platform has them", () => {
    const entry = section("Built-in tools to know cold")
      .split("\n")
      .find((line) => line.startsWith("**Web Chat tools"));
    expect(entry).toBeDefined();
    // The recommended four, in the heading; the combined read still exists.
    expect(entry).toContain(
      "**Web Chat tools (`get_page_state`, `get_page_actions`, `do_page_action`, `navigate`)"
    );
    expect(entry).toContain("`get_page_data` still exists and returns state and actions in one call");
    expect(entry).toContain("`@ajentify/chat`");
  });

  it("stays a lean briefing", () => {
    expect(prompt.length).toBeGreaterThan(9_000);
    // 14,000 until the conversation tools (list_contexts, read_context) and
    // their playbook were added; 14,500 until get_page_data became
    // get_page_state and get_page_actions, with when to call each; 15,000
    // until the twelve tools that change the organization were added, each
    // with a line in the tool reference, and "Making changes" was rewritten
    // around them; 19,000 until the playbook for work inside the user's
    // Google or Microsoft account (a helper agent does it, not Aj) was added.
    expect(prompt.length).toBeLessThan(20_500);
  });
});
