import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";

import { createAjToolHandlers } from "../aj-chat-shell";

/**
 * Holds the three places that describe Aj's tools together: the manifest
 * (`ajentify.json`, what the model is told), the chat shell (what runs in the
 * browser) and the quick reference in the system prompt.
 */

interface ManifestTool {
  name: string;
  description?: string;
  input_schema?: {
    type?: string;
    properties?: Record<string, { type?: string | string[]; description?: string }>;
    required?: string[];
    additionalProperties?: boolean;
  };
  input_schema_file?: string;
  code?: string;
  code_file?: string;
  is_client_side_tool?: boolean;
}

interface Manifest {
  tools: Record<string, ManifestTool>;
  agents: Record<string, { prompt_file?: string; tools?: string[] }>;
}

// vitest runs from the repo root.
const ROOT = process.cwd();
const manifest = JSON.parse(readFileSync(path.join(ROOT, "ajentify.json"), "utf8")) as Manifest;
const aj = manifest.agents.aj;
const attached = aj.tools ?? [];

/**
 * Built-in client-side tools from the platform's registry ("Web Chat"
 * category). They are attached by id and need no manifest entry.
 * `get_page_state` and `get_page_actions` are the two halves of the older
 * `get_page_data`, which the platform still has and Aj no longer uses.
 */
const BUILT_IN_WEB_CHAT_TOOLS = ["get_page_state", "get_page_actions", "do_page_action", "navigate"];
/**
 * Routed by `@ajentify/chat` (0.9.0 and later) to the page hooks, not to the
 * shell: the first two read what the page registers with `useGetPageData`.
 */
const HANDLED_BY_PAGE_HOOKS = ["get_page_state", "get_page_actions", "do_page_action"];

const handlerNames = Object.keys(createAjToolHandlers({ navigateTo: () => {} }));

describe("Aj manifest", () => {
  it("attaches the page tools, navigation and docs", () => {
    for (const id of [...BUILT_IN_WEB_CHAT_TOOLS, "view_docs"]) {
      expect(attached).toContain(id);
    }
  });

  it("reads a page with get_page_state and get_page_actions, not with get_page_data", () => {
    // One call that returns the state and the whole action menu every time
    // is what filled a conversation's context.
    expect(attached).not.toContain("get_page_data");
    expect(attached.slice(0, 4)).toEqual([
      "get_page_state",
      "get_page_actions",
      "do_page_action",
      "navigate",
    ]);
    // Built-in tool ids: the platform defines them, the manifest does not.
    for (const id of ["get_page_state", "get_page_actions", "get_page_data"]) {
      expect(manifest.tools, id).not.toHaveProperty(id);
    }
  });

  it("has no handler in the chat shell for the tools the page hooks answer", () => {
    for (const id of HANDLED_BY_PAGE_HOOKS) {
      expect(handlerNames, id).not.toContain(id);
    }
    expect(handlerNames).not.toContain("get_page_data");
  });

  it("attaches the list tools for every resource Aj helps set up", () => {
    for (const id of [
      "list_mcp_connections",
      "list_filesystems",
      "list_phone_numbers",
      "list_schedules",
      "list_integrations",
      "list_default_tools",
    ]) {
      expect(attached).toContain(id);
    }
  });

  it("attaches the tools that find and read conversations", () => {
    for (const id of ["list_contexts", "read_context"]) {
      expect(attached).toContain(id);
      expect(handlerNames).toContain(id);
    }
  });

  it("defines every attached tool, or it is a built-in Web Chat tool", () => {
    const undefinedTools = attached.filter(
      (id) => !(id in manifest.tools) && !BUILT_IN_WEB_CHAT_TOOLS.includes(id)
    );
    expect(undefinedTools).toEqual([]);
  });

  it("attaches each tool once and leaves no defined tool unattached", () => {
    expect(new Set(attached).size).toBe(attached.length);
    expect(Object.keys(manifest.tools).filter((id) => !attached.includes(id))).toEqual([]);
  });

  it("keeps every tool client-side: server-side tools would act on Aj's own org", () => {
    for (const [id, tool] of Object.entries(manifest.tools)) {
      expect(tool.is_client_side_tool, id).toBe(true);
      expect(tool.code ?? tool.code_file, id).toBeUndefined();
    }
  });

  it("names each tool after its key and describes it for the model", () => {
    for (const [id, tool] of Object.entries(manifest.tools)) {
      expect(tool.name, id).toBe(id);
      expect((tool.description ?? "").length, id).toBeGreaterThan(40);
    }
  });

  it("has a handler in the chat shell for every client-side tool the page hooks do not handle", () => {
    const needHandler = attached.filter((id) => !HANDLED_BY_PAGE_HOOKS.includes(id));
    expect(needHandler.filter((id) => !handlerNames.includes(id))).toEqual([]);
  });

  it("has no handler for a tool Aj is not given", () => {
    expect(handlerNames.filter((id) => !attached.includes(id))).toEqual([]);
  });

  it("declares the arguments of the tools that take them", () => {
    expect(Object.keys(manifest.tools.list_default_tools.input_schema?.properties ?? {})).toEqual([
      "category",
      "tool_id",
    ]);
    expect(Object.keys(manifest.tools.list_schedules.input_schema?.properties ?? {})).toEqual([
      "agent_id",
    ]);
    expect(Object.keys(manifest.tools.list_contexts.input_schema?.properties ?? {})).toEqual([
      "agent_id",
      "client_id",
      "limit",
      "cursor",
    ]);
    expect(Object.keys(manifest.tools.read_context.input_schema?.properties ?? {})).toEqual([
      "context_id",
      "offset",
      "limit",
      "include_tool_io",
      "include_system_prompt",
    ]);
  });

  it("requires only read_context's context_id, and lets every optional argument be null", () => {
    expect(manifest.tools.list_contexts.input_schema?.required).toEqual([]);
    expect(manifest.tools.read_context.input_schema?.required).toEqual(["context_id"]);
    for (const id of ["list_default_tools", "list_schedules", "list_contexts", "read_context"]) {
      const schema = manifest.tools[id].input_schema!;
      expect(schema.type, id).toBe("object");
      expect(schema.additionalProperties, id).toBe(false);
      for (const [name, property] of Object.entries(schema.properties ?? {})) {
        expect((property.description ?? "").length, `${id}.${name}`).toBeGreaterThan(20);
        if ((schema.required ?? []).includes(name)) continue;
        // A model that fills in every argument sends null for the ones it omits.
        expect(property.type, `${id}.${name}`).toContain("null");
      }
    }
  });

  it("tells the model how read_context marks a cut and how to continue", () => {
    const description = manifest.tools.read_context.description ?? "";
    expect(description).toContain("[truncated: first N of M characters shown]");
    expect(description).toContain("next_offset");
    expect(description).toContain("include_tool_io");
  });

  it("does not mention integrations that do not exist or built-in tools that were removed", () => {
    const text = JSON.stringify(manifest);
    expect(text).not.toMatch(/jira/i);
    for (const banned of [
      "pass_event",
      "append_memory",
      "read_memory",
      "write_memory",
      "delete_memory",
      "view_memory_shape",
      "open_memory_window",
      // The mark list_default_tools put on those categories before they went.
      "retiring",
    ]) {
      expect(text).not.toContain(banned);
    }
  });

  it("describes JSON documents as records, not as agent memory", () => {
    expect(manifest.tools.list_json_documents.description).not.toMatch(/memory/i);
  });
});

// --- The tools that write ------------------------------------------------------

/** One area's part of the manifest, kept beside its handlers in `src/lib/aj`. */
interface ManifestFragment {
  tools: Record<string, ManifestTool>;
  prompt_reference: string[];
}

const FRAGMENT_AREAS = ["filesystems", "mcp", "integrations", "phone-numbers"];
const fragments = FRAGMENT_AREAS.map((area) => ({
  area,
  fragment: JSON.parse(
    readFileSync(path.join(ROOT, "src/lib/aj/manifest", `${area}.json`), "utf8")
  ) as ManifestFragment,
}));
const writeToolIds = fragments.flatMap(({ fragment }) => Object.keys(fragment.tools));

describe("Aj's tools that change the organization", () => {
  it("are the twelve the areas define, each in one area only", () => {
    expect(new Set(writeToolIds).size).toBe(writeToolIds.length);
    expect([...writeToolIds].sort()).toEqual(
      [
        "create_filesystem",
        "read_filesystem_path",
        "create_filesystem_folder",
        "write_filesystem_file",
        "edit_filesystem_file",
        "move_filesystem_path",
        "create_mcp_connection",
        "list_mcp_server_tools",
        "set_mcp_connection_tools",
        "connect_integration",
        "register_phone_number",
        "set_phone_number_agent",
      ].sort()
    );
  });

  it("are in ajentify.json exactly as their area's fragment has them, attached and handled", () => {
    // The fragment is what the area's own tests check against its handlers;
    // the manifest is what is deployed. They must not drift apart.
    for (const { area, fragment } of fragments) {
      for (const [id, tool] of Object.entries(fragment.tools)) {
        expect(manifest.tools[id], `${area}: ${id}`).toEqual(tool);
        expect(attached, id).toContain(id);
        expect(handlerNames, id).toContain(id);
      }
    }
  });

  it("declare their arguments the way a model fills them in", () => {
    for (const id of writeToolIds) {
      const schema = manifest.tools[id].input_schema!;
      expect(schema, id).toBeDefined();
      expect(schema.type, id).toBe("object");
      expect(schema.additionalProperties, id).toBe(false);
      for (const name of schema.required ?? []) {
        expect(Object.keys(schema.properties ?? {}), `${id}.${name}`).toContain(name);
      }
      for (const [name, property] of Object.entries(schema.properties ?? {})) {
        expect((property.description ?? "").length, `${id}.${name}`).toBeGreaterThan(20);
        if ((schema.required ?? []).includes(name)) continue;
        // A model that fills in every argument sends null for the ones it omits.
        expect(property.type, `${id}.${name}`).toContain("null");
      }
    }
  });

  it("have no argument for a secret", () => {
    // A secret typed into the chat is stored with the conversation and sent
    // to a model provider. The user types it into the page's own field.
    for (const id of writeToolIds) {
      for (const name of Object.keys(manifest.tools[id].input_schema?.properties ?? {})) {
        expect(name, `${id}.${name}`).not.toMatch(/token|secret|password|api_?key|credential/i);
      }
    }
    expect(manifest.tools.register_phone_number.description).toMatch(
      /never ask the user for it in the chat/
    );
  });

  it("delete nothing: a deletion is confirmed by the user in the page's own dialog", () => {
    for (const id of attached) {
      expect(id, id).not.toMatch(/^(delete|remove|revoke)_/);
    }
  });

  it("say whether they take effect at once or wait for the user", () => {
    const waits = ["connect_integration", "register_phone_number"];
    const readsOnly = ["read_filesystem_path", "list_mcp_server_tools"];
    for (const id of writeToolIds) {
      const description = manifest.tools[id].description ?? "";
      if (waits.includes(id)) {
        expect(description, id).toContain("waiting_for_user");
        expect(description, id).toMatch(/nothing by itself/);
      } else if (readsOnly.includes(id)) {
        expect(description, id).toMatch(/Changes nothing|nothing is changed/);
      } else if (id === "create_mcp_connection") {
        // At once for a server without sign-in, the user's step for one with it.
        expect(description).toContain("connected immediately");
        expect(description).toContain("waiting_for_user");
      } else {
        expect(description, id).toMatch(/Takes effect immediately/);
      }
    }
  });

  it("are listed in the prompt's tool reference with each area's own line", () => {
    const prompt = readFileSync(path.join(ROOT, aj.prompt_file ?? ""), "utf8");
    const reference = prompt.slice(prompt.indexOf("# Your tools"));
    for (const { area, fragment } of fragments) {
      expect(fragment.prompt_reference, area).toHaveLength(Object.keys(fragment.tools).length);
      for (const line of fragment.prompt_reference) {
        expect(reference, `${area}: ${line}`).toContain(`${line}\n`);
      }
    }
  });
});

describe("Aj prompt tool reference", () => {
  const prompt = readFileSync(path.join(ROOT, aj.prompt_file ?? ""), "utf8");
  const heading = "# Your tools";
  const reference = prompt.slice(prompt.indexOf(heading));

  it("is the last section of the prompt", () => {
    expect(aj.prompt_file).toBe("prompts/aj.md");
    expect(prompt).toContain(heading);
    expect(reference.slice(heading.length)).not.toMatch(/^# /m);
  });

  it("lists both page-reading tools and not the one they replace", () => {
    expect(reference).toContain("- `get_page_state()`: ");
    expect(reference).toContain("- `get_page_actions()`: ");
    expect(reference).not.toContain("get_page_data");
  });

  it("lists exactly the tools attached to Aj", () => {
    // Every `name` or `name(args)` in backticks. Argument names sit inside
    // the parentheses, and `list_*` / `/docs` are not identifiers, so none
    // of those match.
    const listed = new Set(
      [...reference.matchAll(/`([a-z][a-z0-9_]*)(?:\([^`]*\))?`/g)].map((m) => m[1])
    );
    expect([...listed].sort()).toEqual([...attached].sort());
  });
});
