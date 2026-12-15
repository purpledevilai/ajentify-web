import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EDITS_SCHEMA } from "@ajentify/chat";
import type { ApiFilesystem } from "@/types/api";

const listFilesystems = vi.fn();
const createFilesystem = vi.fn();
const updateFilesystem = vi.fn();
const deleteFilesystem = vi.fn();
const getNode = vi.fn();
const createFolder = vi.fn();
const updateFolder = vi.fn();
const createFile = vi.fn();
const updateFile = vi.fn();
const movePath = vi.fn();
const deleteNode = vi.fn();

vi.mock("@/lib/api/filesystems", () => ({
  filesystemsApi: {
    list: (...a: unknown[]) => listFilesystems(...a),
    create: (...a: unknown[]) => createFilesystem(...a),
    update: (...a: unknown[]) => updateFilesystem(...a),
    delete: (...a: unknown[]) => deleteFilesystem(...a),
    node: (...a: unknown[]) => getNode(...a),
    createFolder: (...a: unknown[]) => createFolder(...a),
    updateFolder: (...a: unknown[]) => updateFolder(...a),
    createFile: (...a: unknown[]) => createFile(...a),
    updateFile: (...a: unknown[]) => updateFile(...a),
    move: (...a: unknown[]) => movePath(...a),
    deleteNode: (...a: unknown[]) => deleteNode(...a),
  },
}));

import {
  FILESYSTEM_READ_LIMITS,
  createFilesystemToolHandlers,
  type FilesystemTools,
} from "../filesystem-tools";
import { cutText } from "@/components/chat/aj-chat-shell";
import { ApiError } from "@/lib/api/errors";
import {
  useFilesystemRevisionsStore,
  useFilesystemsStore,
} from "@/lib/stores/filesystems-store";
import { useOrgStore } from "@/lib/stores/org-store";

const navigateTo = vi.fn();
const handlers = createFilesystemToolHandlers({ navigateTo });

/** Handlers ignore the SDK's call metadata; this keeps the calls short. */
const ctx = <T extends string>(toolName: T) => ({ toolCallId: "call_1", toolName });

const FS = "11111111-2222-4333-8444-555555555555";
const OTHER_FS = "99999999-2222-4333-8444-555555555555";

function filesystem(over: Partial<ApiFilesystem> = {}): ApiFilesystem {
  return {
    filesystem_id: FS,
    org_id: "o1",
    name: "Support memory",
    description: "What the support agent knows.",
    created_at: 100,
    updated_at: 200,
    ...over,
  };
}

/** The organization's filesystems, as the list endpoint returns them. */
function seed(rows: ApiFilesystem[] = [filesystem()]) {
  listFilesystems.mockResolvedValue({ filesystems: rows });
}

/** An error as the API client throws it: a status, and the body's message and code. */
function apiError(status: number, code: string | undefined, message: string) {
  return new ApiError(status, { error: message, ...(code ? { code } : {}) });
}

function revision(id: string = FS): number {
  return useFilesystemRevisionsStore.getState().revisions[id] ?? 0;
}

const CREDENTIAL_KEY = /token|secret|password|api[_-]?key|authorization|credential/i;

/** No key at any depth of a tool result may name a credential. */
function expectNoCredential(value: unknown) {
  const keys: string[] = [];
  JSON.stringify(value, (key, v) => {
    if (key) keys.push(key);
    return v;
  });
  expect(keys.filter((k) => CREDENTIAL_KEY.test(k))).toEqual([]);
  expect(JSON.stringify(value)).not.toContain("sk-do-not-leak");
}

/** A field the API might add to a row one day; no result may carry it. */
const LEAK = { access_token: "sk-do-not-leak", org_id: "o1" };

const apiMocks = [
  listFilesystems,
  createFilesystem,
  updateFilesystem,
  deleteFilesystem,
  getNode,
  createFolder,
  updateFolder,
  createFile,
  updateFile,
  movePath,
  deleteNode,
];

beforeEach(() => {
  for (const mock of [...apiMocks, navigateTo]) mock.mockReset();
  useFilesystemsStore.getState().reset();
  useFilesystemRevisionsStore.setState({ revisions: {} });
  useOrgStore.setState({ activeOrgId: "o1" });
  seed();
});

afterEach(() => {
  // No tool deletes, and none moves the user.
  expect(deleteFilesystem).not.toHaveBeenCalled();
  expect(deleteNode).not.toHaveBeenCalled();
  expect(navigateTo).not.toHaveBeenCalled();
});

// --- Every tool that takes a path -------------------------------------------------

/** One call per path argument, with the other arguments valid. */
const PATH_CALLS: Array<{ name: string; call: (path: unknown) => Promise<unknown> }> = [
  {
    name: "read_filesystem_path",
    call: (p) => Promise.resolve(handlers.read_filesystem_path({ path: p as string }, ctx("read_filesystem_path"))),
  },
  {
    name: "create_filesystem_folder",
    call: (p) =>
      Promise.resolve(
        handlers.create_filesystem_folder(
          { path: p as string, description: "Notes." },
          ctx("create_filesystem_folder")
        )
      ),
  },
  {
    name: "write_filesystem_file",
    call: (p) =>
      Promise.resolve(
        handlers.write_filesystem_file({ path: p as string, content: "hello" }, ctx("write_filesystem_file"))
      ),
  },
  {
    name: "edit_filesystem_file",
    call: (p) =>
      Promise.resolve(
        handlers.edit_filesystem_file(
          { path: p as string, edits: [{ operation: "delete", target: "x" }] },
          ctx("edit_filesystem_file")
        )
      ),
  },
  {
    name: "move_filesystem_path (source_path)",
    call: (p) =>
      Promise.resolve(
        handlers.move_filesystem_path(
          { source_path: p as string, destination_path: `/${FS}/b.md` },
          ctx("move_filesystem_path")
        )
      ),
  },
  {
    name: "move_filesystem_path (destination_path)",
    call: (p) =>
      Promise.resolve(
        handlers.move_filesystem_path(
          { source_path: `/${FS}/a.md`, destination_path: p as string },
          ctx("move_filesystem_path")
        )
      ),
  },
];

/** Requests that read or change a filesystem's contents. */
const contentMocks = [getNode, createFolder, updateFolder, createFile, updateFile, movePath, updateFilesystem];

describe.each(PATH_CALLS)("$name: the path argument", ({ call }) => {
  it.each([undefined, null, "", "   ", 42])("rejects a missing path (%j)", async (value) => {
    const result = await call(value);

    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
    expect((result as { error: string }).error).toContain("/<filesystem_id>");
    for (const mock of contentMocks) expect(mock).not.toHaveBeenCalled();
  });

  it.each(["notes/todo.md", "/"])("rejects a path that names no filesystem (%s)", async (value) => {
    const result = await call(value);

    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
    for (const mock of contentMocks) expect(mock).not.toHaveBeenCalled();
  });

  it.each([`/${FS}/a//b`, `/${FS}/../x`, `/${FS}/./x`])("rejects an invalid path (%s)", async (value) => {
    const result = await call(value);

    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
    for (const mock of contentMocks) expect(mock).not.toHaveBeenCalled();
  });

  it("rejects a path written in the internal form, pointing at list_filesystems", async () => {
    const result = await call("/notes/todo.md");

    expect(result).toMatchObject({ ok: false, code: "not_found" });
    const error = (result as { error: string }).error;
    expect(error).toContain("no filesystem with id 'notes'");
    expect(error).toContain("list_filesystems");
    for (const mock of contentMocks) expect(mock).not.toHaveBeenCalled();
  });

  it("rejects a filesystem that is not in the active organization", async () => {
    const result = await call(`/${OTHER_FS}/notes.md`);

    expect(result).toMatchObject({ ok: false, code: "not_found" });
    expect((result as { error: string }).error).toContain("list_filesystems");
    expect(listFilesystems).toHaveBeenCalledWith("o1");
    for (const mock of contentMocks) expect(mock).not.toHaveBeenCalled();
  });

  it("fails without an active organization, before any request", async () => {
    useOrgStore.setState({ activeOrgId: null });

    const result = await call(`/${FS}/notes.md`);

    expect(result).toEqual({
      ok: false,
      error: "no organization is active in the dashboard; the user opens one on /app.",
      code: "no_organization",
    });
    for (const mock of apiMocks) expect(mock).not.toHaveBeenCalled();
  });

  it("returns a failure when the organization's filesystems cannot be loaded", async () => {
    listFilesystems.mockRejectedValue(apiError(500, undefined, "boom"));

    const result = await call(`/${FS}/notes.md`);

    expect(result).toMatchObject({ ok: false, code: "request_failed" });
    expect((result as { error: string }).error).toBe(
      "could not load the organization's filesystems: boom"
    );
    for (const mock of contentMocks) expect(mock).not.toHaveBeenCalled();
  });
});

describe("the organization's filesystem list", () => {
  it("is loaded once and reused by later calls", async () => {
    getNode.mockResolvedValue({ type: "folder", path: "/", name: "", parent_path: "/", description: "", children: [] });

    await handlers.read_filesystem_path({ path: `/${FS}` }, ctx("read_filesystem_path"));
    await handlers.read_filesystem_path({ path: `/${FS}` }, ctx("read_filesystem_path"));

    expect(listFilesystems).toHaveBeenCalledTimes(1);
  });

  it("is fetched again when a cached list does not have the filesystem", async () => {
    // Loaded before the filesystem existed (made in another tab, or by an agent).
    useFilesystemsStore.setState({ data: [], loaded: true });
    getNode.mockResolvedValue({ type: "folder", path: "/", name: "", parent_path: "/", description: "", children: [] });

    const result = await handlers.read_filesystem_path({ path: `/${FS}` }, ctx("read_filesystem_path"));

    expect(result).toMatchObject({ ok: true, type: "folder" });
    expect(listFilesystems).toHaveBeenCalledTimes(1);
    expect(useFilesystemsStore.getState().data.map((f) => f.filesystem_id)).toEqual([FS]);
  });
});

// --- create_filesystem -------------------------------------------------------------

describe("create_filesystem", () => {
  const call = (args: FilesystemTools["create_filesystem"]["args"]) =>
    Promise.resolve(handlers.create_filesystem(args, ctx("create_filesystem")));

  it("creates it in the active organization and returns the summary", async () => {
    const created = filesystem({ name: "Recipes", description: "Family recipes." });
    createFilesystem.mockResolvedValue({ ...created, ...LEAK });

    const result = await call({ name: "  Recipes ", description: " Family recipes. " });

    expect(createFilesystem).toHaveBeenCalledWith({
      name: "Recipes",
      description: "Family recipes.",
      org_id: "o1",
    });
    expect(result).toEqual({
      ok: true,
      filesystem: {
        filesystem_id: FS,
        name: "Recipes",
        description: "Family recipes.",
        root_path: `/${FS}`,
        created_at: 100,
        updated_at: 200,
      },
    });
    expectNoCredential(result);
  });

  it("puts the new filesystem in the list the pages render from", async () => {
    useFilesystemsStore.setState({ data: [], loaded: true });
    createFilesystem.mockResolvedValue(filesystem());

    await call({ name: "Support memory", description: "What the support agent knows." });

    expect(useFilesystemsStore.getState().data.map((f) => f.filesystem_id)).toEqual([FS]);
  });

  it("returns the API's failure", async () => {
    createFilesystem.mockRejectedValue(apiError(403, undefined, "User does not have access to this organization"));

    const result = await call({ name: "Recipes", description: "Family recipes." });

    expect(result).toEqual({
      ok: false,
      error: "could not create the filesystem 'Recipes': User does not have access to this organization",
      code: "no_access",
    });
  });

  it.each([
    [{ description: "d" }, "`name`"],
    [{ name: null, description: "d" }, "`name`"],
    [{ name: "  ", description: "d" }, "`name`"],
    [{ name: "n" }, "`description`"],
    [{ name: "n", description: null }, "`description`"],
    [{ name: "n", description: "" }, "`description`"],
  ])("rejects %j", async (args, missing) => {
    const result = await call(args);

    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
    expect((result as { error: string }).error).toContain(missing);
    expect(createFilesystem).not.toHaveBeenCalled();
  });

  it("rejects a name longer than the form allows", async () => {
    const result = await call({ name: "n".repeat(121), description: "d" });

    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
    expect((result as { error: string }).error).toContain("at most 120");
    expect(createFilesystem).not.toHaveBeenCalled();
  });

  it("fails without an active organization", async () => {
    useOrgStore.setState({ activeOrgId: null });

    const result = await call({ name: "Recipes", description: "Family recipes." });

    expect(result).toMatchObject({ ok: false, code: "no_organization" });
    expect(createFilesystem).not.toHaveBeenCalled();
  });
});

// --- read_filesystem_path ----------------------------------------------------------

describe("read_filesystem_path", () => {
  const call = (args: FilesystemTools["read_filesystem_path"]["args"]) =>
    Promise.resolve(handlers.read_filesystem_path(args, ctx("read_filesystem_path")));

  it("lists a folder with every path in the agent-facing form", async () => {
    getNode.mockResolvedValue({
      type: "folder",
      path: "/notes",
      name: "notes",
      parent_path: "/",
      description: "Running notes.",
      children: [
        { name: "archive", path: "/notes/archive", type: "folder", description: "Old notes.", ...LEAK },
        { name: "todo.md", path: "/notes/todo.md", type: "file", size_bytes: 12 },
      ],
      ...LEAK,
    });

    const result = await call({ path: `/${FS}/notes/`, offset: null });

    expect(getNode).toHaveBeenCalledWith(FS, "/notes");
    expect(result).toEqual({
      ok: true,
      type: "folder",
      path: `/${FS}/notes`,
      description: "Running notes.",
      children: [
        { path: `/${FS}/notes/archive`, name: "archive", type: "folder", description: "Old notes." },
        { path: `/${FS}/notes/todo.md`, name: "todo.md", type: "file", size_bytes: 12 },
      ],
      child_count: 2,
      next_offset: null,
    });
    expectNoCredential(result);
  });

  it("reads the root folder at the filesystem's root_path", async () => {
    getNode.mockResolvedValue({
      type: "folder",
      path: "/",
      name: "",
      parent_path: "/",
      description: "What the support agent knows.",
      children: [{ name: "notes", path: "/notes", type: "folder", description: "" }],
    });

    const result = await call({ path: `/${FS}` });

    expect(getNode).toHaveBeenCalledWith(FS, "/");
    expect(result).toMatchObject({
      ok: true,
      type: "folder",
      path: `/${FS}`,
      children: [{ path: `/${FS}/notes`, name: "notes", type: "folder", description: "" }],
    });
  });

  it("pages a folder with more children than one call returns", async () => {
    const total = FILESYSTEM_READ_LIMITS.folderChildren + 5;
    getNode.mockResolvedValue({
      type: "folder",
      path: "/big",
      name: "big",
      parent_path: "/",
      description: "",
      children: Array.from({ length: total }, (_, i) => ({
        name: `f${i}.md`,
        path: `/big/f${i}.md`,
        type: "file",
        size_bytes: i,
      })),
    });

    const first = await call({ path: `/${FS}/big` });
    expect(first).toMatchObject({
      child_count: total,
      next_offset: FILESYSTEM_READ_LIMITS.folderChildren,
    });
    expect((first as { children: unknown[] }).children).toHaveLength(FILESYSTEM_READ_LIMITS.folderChildren);

    const second = await call({ path: `/${FS}/big`, offset: FILESYSTEM_READ_LIMITS.folderChildren });
    expect(second).toMatchObject({ child_count: total, next_offset: null });
    const children = (second as { children: Array<{ name: string }> }).children;
    expect(children).toHaveLength(5);
    expect(children[0].name).toBe(`f${FILESYSTEM_READ_LIMITS.folderChildren}.md`);
  });

  it("cuts a long child description and marks the cut", async () => {
    const long = "d".repeat(FILESYSTEM_READ_LIMITS.childDescriptionChars + 50);
    getNode.mockResolvedValue({
      type: "folder",
      path: "/",
      name: "",
      parent_path: "/",
      description: long,
      children: [{ name: "a", path: "/a", type: "folder", description: long }],
    });

    const result = (await call({ path: `/${FS}` })) as {
      description: string;
      children: Array<{ description: string }>;
    };

    expect(result.children[0].description).toBe(
      cutText(long, FILESYSTEM_READ_LIMITS.childDescriptionChars).text
    );
    // The folder that was asked for keeps its own description whole.
    expect(result.description).toBe(long);
  });

  it("returns a short file whole", async () => {
    getNode.mockResolvedValue({
      type: "file",
      path: "/notes/todo.md",
      name: "todo.md",
      parent_path: "/notes",
      content: "- buy milk\n",
      size_bytes: 11,
      created_at: 100,
      updated_at: 300,
      ...LEAK,
    });

    const result = await call({ path: `/${FS}/notes/todo.md` });

    expect(getNode).toHaveBeenCalledWith(FS, "/notes/todo.md");
    expect(result).toEqual({
      ok: true,
      type: "file",
      path: `/${FS}/notes/todo.md`,
      content: "- buy milk\n",
      size_bytes: 11,
      updated_at: 300,
      total_chars: 11,
      offset: 0,
      next_offset: null,
    });
    expectNoCredential(result);
  });

  it("cuts a long file the way the shell's cutText marks a cut, and continues from next_offset", async () => {
    const max = FILESYSTEM_READ_LIMITS.fileChars;
    const content = Array.from({ length: 6000 }, (_, i) => `line ${i}`).join("\n");
    expect(content.length).toBeGreaterThan(2 * max);
    getNode.mockResolvedValue({
      type: "file",
      path: "/big.md",
      name: "big.md",
      parent_path: "/",
      content,
      size_bytes: content.length,
      created_at: 1,
      updated_at: 2,
    });

    const first = (await call({ path: `/${FS}/big.md` })) as { content: string; next_offset: number };
    expect(first.content).toBe(cutText(content, max).text);
    expect(first.content.endsWith(`\n…[truncated: first ${max} of ${content.length} characters shown]`)).toBe(true);
    expect(first.next_offset).toBe(max);

    // Read to the end: the pieces, without their markers, are the file.
    let read = first.content.slice(0, max);
    let next: number | null = first.next_offset;
    let calls = 1;
    while (next !== null) {
      const piece = (await call({ path: `/${FS}/big.md`, offset: next })) as {
        content: string;
        offset: number;
        total_chars: number;
        next_offset: number | null;
      };
      expect(piece.offset).toBe(next);
      expect(piece.total_chars).toBe(content.length);
      const end: number = piece.next_offset ?? content.length;
      if (piece.next_offset !== null) {
        expect(piece.content).toContain(
          `\n…[truncated: ${max} of ${content.length} characters shown, starting at offset ${next}]`
        );
      }
      read += piece.content.slice(0, end - next);
      next = piece.next_offset;
      calls += 1;
    }
    expect(read).toBe(content);
    expect(calls).toBe(Math.ceil(content.length / max));
  });

  it("does not cut a file in the middle of a surrogate pair", async () => {
    const max = FILESYSTEM_READ_LIMITS.fileChars;
    const content = `${"a".repeat(max - 1)}😀${"b".repeat(10)}`;
    getNode.mockResolvedValue({
      type: "file",
      path: "/e.md",
      name: "e.md",
      parent_path: "/",
      content,
      size_bytes: content.length + 2,
      created_at: 1,
      updated_at: 2,
    });

    const first = (await call({ path: `/${FS}/e.md` })) as { content: string; next_offset: number };
    expect(first.next_offset).toBe(max - 1);
    expect(first.content.startsWith(`${"a".repeat(max - 1)}\n…[truncated:`)).toBe(true);

    const rest = (await call({ path: `/${FS}/e.md`, offset: first.next_offset })) as { content: string };
    expect(rest.content).toBe(`😀${"b".repeat(10)}`);
  });

  it("rejects an offset past the end", async () => {
    getNode.mockResolvedValue({
      type: "file",
      path: "/a.md",
      name: "a.md",
      parent_path: "/",
      content: "short",
      size_bytes: 5,
      created_at: 1,
      updated_at: 2,
    });

    const result = await call({ path: `/${FS}/a.md`, offset: 5 });

    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
    expect((result as { error: string }).error).toContain("has 5 characters");
  });

  it("reads an empty file", async () => {
    getNode.mockResolvedValue({
      type: "file",
      path: "/empty.md",
      name: "empty.md",
      parent_path: "/",
      content: "",
      size_bytes: 0,
      created_at: 1,
      updated_at: 2,
    });

    expect(await call({ path: `/${FS}/empty.md` })).toMatchObject({
      ok: true,
      content: "",
      total_chars: 0,
      next_offset: null,
    });
  });

  it("returns not_found when nothing is at the path, with the path in the agent-facing form", async () => {
    getNode.mockRejectedValue(
      apiError(404, "not_found", 'No file or folder exists at the supplied path. {"path": "/nope.md"}')
    );

    const result = await call({ path: `/${FS}/nope.md` });

    expect(result).toEqual({
      ok: false,
      error: `could not read /${FS}/nope.md: No file or folder exists at the supplied path. {"path":"/${FS}/nope.md"}`,
      code: "not_found",
    });
  });

  it("returns a failure, not an exception, when the API answers with nothing", async () => {
    getNode.mockResolvedValue(undefined);

    const result = await call({ path: `/${FS}/a.md` });

    expect(result).toMatchObject({ ok: false, code: "internal_error" });
    expect((result as { error: string }).error).toContain("read_filesystem_path failed unexpectedly");
  });
});

// --- create_filesystem_folder ------------------------------------------------------

describe("create_filesystem_folder", () => {
  const call = (args: FilesystemTools["create_filesystem_folder"]["args"]) =>
    Promise.resolve(handlers.create_filesystem_folder(args, ctx("create_filesystem_folder")));

  const folderRow = (internal: string, description: string) => ({
    type: "folder",
    path: internal,
    name: internal.split("/").pop(),
    parent_path: "/",
    description,
    created_at: 1,
    updated_at: 2,
    ...LEAK,
  });

  it("creates the folder and says so", async () => {
    createFolder.mockResolvedValue(folderRow("/customers", "One folder per customer."));

    const result = await call({
      path: `/${FS}/customers`,
      description: " One folder per customer. ",
      create_parents: null,
    });

    expect(createFolder).toHaveBeenCalledWith(FS, {
      path: "/customers",
      description: "One folder per customer.",
      create_parents: undefined,
    });
    expect(updateFolder).not.toHaveBeenCalled();
    expect(result).toEqual({
      ok: true,
      folder: { path: `/${FS}/customers`, description: "One folder per customer." },
      created: true,
    });
    expectNoCredential(result);
    expect(revision()).toBe(1);
  });

  it("creates missing parents when asked, and names them", async () => {
    createFolder.mockResolvedValue({
      ...folderRow("/customers/acme/calls", "Call notes."),
      parents_created: ["/customers", "/customers/acme"],
    });

    const result = await call({
      path: `/${FS}/customers/acme/calls`,
      description: "Call notes.",
      create_parents: true,
    });

    expect(createFolder).toHaveBeenCalledWith(FS, {
      path: "/customers/acme/calls",
      description: "Call notes.",
      create_parents: true,
    });
    expect(result).toMatchObject({
      ok: true,
      created: true,
      parents_created: [`/${FS}/customers`, `/${FS}/customers/acme`],
    });
  });

  it("updates the description of a folder that exists", async () => {
    createFolder.mockRejectedValue(
      apiError(409, "already_exists", 'A file or folder already exists at the supplied path. {"path": "/customers"}')
    );
    updateFolder.mockResolvedValue(folderRow("/customers", "One folder per customer, by name."));

    const result = await call({ path: `/${FS}/customers`, description: "One folder per customer, by name." });

    expect(updateFolder).toHaveBeenCalledWith(FS, {
      path: "/customers",
      description: "One folder per customer, by name.",
    });
    expect(result).toEqual({
      ok: true,
      folder: { path: `/${FS}/customers`, description: "One folder per customer, by name." },
      created: false,
    });
    expect(revision()).toBe(1);
  });

  it("fails when a file is at the path", async () => {
    createFolder.mockRejectedValue(apiError(409, "already_exists", "A file or folder already exists at the supplied path."));
    updateFolder.mockRejectedValue(apiError(400, "not_a_folder", "The path refers to a file, not a folder."));

    const result = await call({ path: `/${FS}/todo.md`, description: "Notes." });

    expect(result).toMatchObject({ ok: false, code: "not_a_folder" });
    expect((result as { error: string }).error).toContain(`/${FS}/todo.md is a file`);
    expect(revision()).toBe(0);
  });

  it("sets the filesystem's description on the root path", async () => {
    await useFilesystemsStore.getState().ensureLoaded();
    updateFilesystem.mockResolvedValue(filesystem({ description: "Everything support needs.", updated_at: 400 }));

    const result = await call({ path: `/${FS}`, description: "Everything support needs." });

    expect(updateFilesystem).toHaveBeenCalledWith(FS, { description: "Everything support needs." });
    expect(createFolder).not.toHaveBeenCalled();
    expect(result).toEqual({
      ok: true,
      folder: { path: `/${FS}`, description: "Everything support needs." },
      created: false,
    });
    expect(useFilesystemsStore.getState().data[0].description).toBe("Everything support needs.");
    expect(revision()).toBe(1);
  });

  it("returns the API's failure with its code and the path it names", async () => {
    createFolder.mockRejectedValue(
      apiError(
        404,
        "parent_not_found",
        'The parent folder does not exist (pass create_parents=true to create it). {"path": "/customers"}'
      )
    );

    const result = await call({ path: `/${FS}/customers/acme`, description: "Acme." });

    expect(result).toEqual({
      ok: false,
      error: `could not create the folder /${FS}/customers/acme: The parent folder does not exist (pass create_parents=true to create it). {"path":"/${FS}/customers"}`,
      code: "parent_not_found",
    });
    expect(updateFolder).not.toHaveBeenCalled();
    expect(revision()).toBe(0);
  });

  it("returns a failure when the existing folder cannot be updated", async () => {
    createFolder.mockRejectedValue(apiError(409, "already_exists", "exists"));
    updateFolder.mockRejectedValue(apiError(500, undefined, "boom"));

    const result = await call({ path: `/${FS}/customers`, description: "x" });

    expect(result).toMatchObject({ ok: false, code: "request_failed" });
    expect((result as { error: string }).error).toContain("its description could not be updated: boom");
  });

  it.each([undefined, null, "", "  "])("rejects a missing description (%j)", async (description) => {
    const result = await call({ path: `/${FS}/customers`, description });

    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
    expect((result as { error: string }).error).toContain("`description`");
    expect(createFolder).not.toHaveBeenCalled();
    expect(updateFilesystem).not.toHaveBeenCalled();
  });
});

// --- write_filesystem_file ---------------------------------------------------------

describe("write_filesystem_file", () => {
  const call = (args: FilesystemTools["write_filesystem_file"]["args"]) =>
    Promise.resolve(handlers.write_filesystem_file(args, ctx("write_filesystem_file")));

  const fileRow = (internal: string, size: number, updated_at: number) => ({
    type: "file",
    path: internal,
    name: internal.split("/").pop(),
    parent_path: "/",
    size_bytes: size,
    created_at: 1,
    updated_at,
    ...LEAK,
  });

  it("creates the file with its content as written", async () => {
    createFile.mockResolvedValue(fileRow("/notes/todo.md", 13, 500));

    const result = await call({
      path: `/${FS}/notes/todo.md`,
      content: "  - buy milk\n",
      create_parents: null,
    });

    expect(createFile).toHaveBeenCalledWith(FS, {
      path: "/notes/todo.md",
      content: "  - buy milk\n",
      create_parents: undefined,
    });
    expect(updateFile).not.toHaveBeenCalled();
    expect(result).toEqual({
      ok: true,
      file: { path: `/${FS}/notes/todo.md`, size_bytes: 13, updated_at: 500 },
      created: true,
    });
    expectNoCredential(result);
    expect(revision()).toBe(1);
  });

  it("creates missing folders when asked, and names them", async () => {
    createFile.mockResolvedValue({ ...fileRow("/a/b/c.md", 1, 500), parents_created: ["/a", "/a/b"] });

    const result = await call({ path: `/${FS}/a/b/c.md`, content: "x", create_parents: true });

    expect(createFile).toHaveBeenCalledWith(FS, { path: "/a/b/c.md", content: "x", create_parents: true });
    expect(result).toMatchObject({ created: true, parents_created: [`/${FS}/a`, `/${FS}/a/b`] });
  });

  it("replaces the whole content of a file that exists", async () => {
    createFile.mockRejectedValue(apiError(409, "already_exists", "A file or folder already exists at the supplied path."));
    updateFile.mockResolvedValue(fileRow("/notes/todo.md", 9, 600));

    const result = await call({ path: `/${FS}/notes/todo.md`, content: "- nothing" });

    // No expected_updated_at: the tool is asked to replace whatever is there.
    expect(updateFile).toHaveBeenCalledWith(FS, { path: "/notes/todo.md", content: "- nothing" });
    expect(result).toEqual({
      ok: true,
      file: { path: `/${FS}/notes/todo.md`, size_bytes: 9, updated_at: 600 },
      created: false,
    });
    expect(revision()).toBe(1);
  });

  it("fails when a folder is at the path", async () => {
    createFile.mockRejectedValue(apiError(409, "already_exists", "exists"));
    updateFile.mockRejectedValue(apiError(400, "not_a_file", "The path refers to a folder, not a file."));

    const result = await call({ path: `/${FS}/notes`, content: "x" });

    expect(result).toMatchObject({ ok: false, code: "not_a_file" });
    expect((result as { error: string }).error).toContain(`/${FS}/notes is a folder`);
    expect(revision()).toBe(0);
  });

  it("refuses the root folder", async () => {
    const result = await call({ path: `/${FS}`, content: "x" });

    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
    expect(createFile).not.toHaveBeenCalled();
  });

  it.each([undefined, null, "", " \n "])("writes nothing without content (%j)", async (content) => {
    const result = await call({ path: `/${FS}/notes/todo.md`, content });

    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
    expect((result as { error: string }).error).toContain("`content`");
    expect(createFile).not.toHaveBeenCalled();
    expect(updateFile).not.toHaveBeenCalled();
  });

  it("returns the API's failure for a file that is too large", async () => {
    createFile.mockRejectedValue(
      apiError(413, "file_too_large", 'File content is 300000 bytes; the limit is 262144 bytes. {"size_bytes": 300000, "max_bytes": 262144}')
    );

    const result = await call({ path: `/${FS}/big.md`, content: "x" });

    expect(result).toMatchObject({ ok: false, code: "file_too_large" });
    expect((result as { error: string }).error).toContain("the limit is 262144 bytes");
    expect(updateFile).not.toHaveBeenCalled();
    expect(revision()).toBe(0);
  });

  it("returns a failure when the request does not reach the API", async () => {
    createFile.mockRejectedValue(new TypeError("Failed to fetch"));

    const result = await call({ path: `/${FS}/a.md`, content: "x" });

    expect(result).toEqual({
      ok: false,
      error: `could not create the file /${FS}/a.md: Failed to fetch`,
      code: "request_failed",
    });
  });
});

// --- edit_filesystem_file ----------------------------------------------------------

describe("edit_filesystem_file", () => {
  const call = (args: FilesystemTools["edit_filesystem_file"]["args"]) =>
    Promise.resolve(handlers.edit_filesystem_file(args, ctx("edit_filesystem_file")));

  const stored = (content: string, updated_at = 700) => ({
    type: "file",
    path: "/notes/todo.md",
    name: "todo.md",
    parent_path: "/notes",
    content,
    size_bytes: content.length,
    created_at: 1,
    updated_at,
  });

  it("applies the edits in order and saves with the version it read", async () => {
    getNode.mockResolvedValue(stored("# Todo\n- buy milk\n- call Sam\n"));
    updateFile.mockResolvedValue({
      type: "file",
      path: "/notes/todo.md",
      name: "todo.md",
      parent_path: "/notes",
      size_bytes: 41,
      updated_at: 701,
      ...LEAK,
    });

    const result = await call({
      path: `/${FS}/notes/todo.md`,
      edits: [
        { operation: "replace", target: "buy milk", content: "buy oat milk" },
        { operation: "insert_after", anchor: "- call Sam\n", content: "- water plants\n" },
        { operation: "delete", target: "# Todo\n" },
      ],
    });

    expect(getNode).toHaveBeenCalledWith(FS, "/notes/todo.md");
    expect(updateFile).toHaveBeenCalledWith(FS, {
      path: "/notes/todo.md",
      content: "- buy oat milk\n- call Sam\n- water plants\n",
      expected_updated_at: 700,
    });
    expect(result).toEqual({
      ok: true,
      file: { path: `/${FS}/notes/todo.md`, size_bytes: 41, updated_at: 701 },
      summary: { replaced: 1, inserted_before: 0, inserted_after: 1, deleted: 1 },
    });
    expectNoCredential(result);
    expect(revision()).toBe(1);
  });

  it("writes nothing when one edit's target is not in the file", async () => {
    getNode.mockResolvedValue(stored("- buy milk\n"));

    const result = await call({
      path: `/${FS}/notes/todo.md`,
      edits: [
        { operation: "replace", target: "buy milk", content: "buy oat milk" },
        { operation: "delete", target: "call Sam" },
      ],
    });

    expect(result).toMatchObject({
      ok: false,
      code: "target_not_found",
      details: { edit_index: 1, match_count: 0 },
    });
    const error = (result as { error: string }).error;
    expect(error).toContain("edit 1 was not found in the file");
    expect(error).toContain(`Nothing was changed in /${FS}/notes/todo.md`);
    expect(updateFile).not.toHaveBeenCalled();
    expect(revision()).toBe(0);
  });

  it("writes nothing when a target matches more than once", async () => {
    getNode.mockResolvedValue(stored("milk\nmilk\n"));

    const result = await call({
      path: `/${FS}/notes/todo.md`,
      edits: [{ operation: "delete", target: "milk" }],
    });

    expect(result).toMatchObject({
      ok: false,
      code: "ambiguous_target",
      details: { edit_index: 0, match_count: 2 },
    });
    expect(updateFile).not.toHaveBeenCalled();
  });

  it("rejects an edit that is not one of the four operations", async () => {
    getNode.mockResolvedValue(stored("milk\n"));

    const result = await call({
      path: `/${FS}/notes/todo.md`,
      edits: [{ operation: "append", content: "x" } as never],
    });

    expect(result).toMatchObject({ ok: false, code: "invalid_edit" });
    expect(updateFile).not.toHaveBeenCalled();
  });

  it.each([undefined, null, [], "replace"])("rejects missing edits (%j) before reading the file", async (edits) => {
    const result = await call({ path: `/${FS}/notes/todo.md`, edits: edits as never });

    expect(result).toMatchObject({ ok: false, code: "empty_edits" });
    expect((result as { error: string }).error).toContain("`edits`");
    expect(getNode).not.toHaveBeenCalled();
    expect(updateFile).not.toHaveBeenCalled();
  });

  it("reports a conflict when the file changed in between, and overwrites nothing", async () => {
    getNode.mockResolvedValue(stored("- buy milk\n"));
    updateFile.mockRejectedValue(
      apiError(409, "conflict", 'The file was modified since you loaded it. {"expected_updated_at": 700, "updated_at": 705, "path": "/notes/todo.md"}')
    );

    const result = await call({
      path: `/${FS}/notes/todo.md`,
      edits: [{ operation: "replace", target: "milk", content: "oat milk" }],
    });

    expect(updateFile).toHaveBeenCalledTimes(1);
    expect(updateFile.mock.calls[0][1]).toMatchObject({ expected_updated_at: 700 });
    expect(result).toMatchObject({ ok: false, code: "conflict" });
    expect((result as { error: string }).error).toContain("nothing was written");
    expect(revision()).toBe(0);
  });

  it("fails on a folder, and on the root, without writing", async () => {
    getNode.mockResolvedValue({ type: "folder", path: "/notes", name: "notes", parent_path: "/", description: "", children: [] });
    const edits = [{ operation: "delete" as const, target: "x" }];

    expect(await call({ path: `/${FS}/notes`, edits })).toMatchObject({ ok: false, code: "not_a_file" });
    expect(await call({ path: `/${FS}`, edits })).toMatchObject({ ok: false, code: "not_a_file" });
    expect(getNode).toHaveBeenCalledTimes(1);
    expect(updateFile).not.toHaveBeenCalled();
  });

  it("returns not_found for a file that does not exist", async () => {
    getNode.mockRejectedValue(apiError(404, "not_found", "No file or folder exists at the supplied path."));

    const result = await call({
      path: `/${FS}/nope.md`,
      edits: [{ operation: "delete", target: "x" }],
    });

    expect(result).toMatchObject({ ok: false, code: "not_found" });
    expect(updateFile).not.toHaveBeenCalled();
  });

  it("returns the API's failure when the save is refused for another reason", async () => {
    getNode.mockResolvedValue(stored("a"));
    updateFile.mockRejectedValue(apiError(413, "file_too_large", "File content is too large."));

    const result = await call({
      path: `/${FS}/notes/todo.md`,
      edits: [{ operation: "insert_after", anchor: "a", content: "b" }],
    });

    expect(result).toMatchObject({ ok: false, code: "file_too_large" });
  });
});

// --- move_filesystem_path ----------------------------------------------------------

describe("move_filesystem_path", () => {
  const call = (args: FilesystemTools["move_filesystem_path"]["args"]) =>
    Promise.resolve(handlers.move_filesystem_path(args, ctx("move_filesystem_path")));

  it("moves inside one filesystem and returns both paths in the agent-facing form", async () => {
    movePath.mockResolvedValue({
      source_path: "/notes/todo.md",
      destination_path: "/archive/todo.md",
      type: "file",
      parents_created: [],
      ...LEAK,
    });

    const result = await call({
      source_path: `/${FS}/notes/todo.md`,
      destination_path: `/${FS}/archive/todo.md`,
      create_parents: null,
    });

    expect(movePath).toHaveBeenCalledWith(FS, {
      source_path: "/notes/todo.md",
      destination_path: "/archive/todo.md",
      create_parents: undefined,
    });
    expect(result).toEqual({
      ok: true,
      source_path: `/${FS}/notes/todo.md`,
      destination_path: `/${FS}/archive/todo.md`,
      type: "file",
    });
    expectNoCredential(result);
    expect(revision()).toBe(1);
  });

  it("creates the destination's folders when asked", async () => {
    movePath.mockResolvedValue({
      source_path: "/notes",
      destination_path: "/archive/2026/notes",
      type: "folder",
      parents_created: ["/archive", "/archive/2026"],
    });

    const result = await call({
      source_path: `/${FS}/notes`,
      destination_path: `/${FS}/archive/2026/notes`,
      create_parents: true,
    });

    expect(movePath.mock.calls[0][1]).toMatchObject({ create_parents: true });
    expect(result).toMatchObject({
      ok: true,
      type: "folder",
      parents_created: [`/${FS}/archive`, `/${FS}/archive/2026`],
    });
  });

  it("refuses a move between two filesystems", async () => {
    seed([filesystem(), filesystem({ filesystem_id: OTHER_FS, name: "Other" })]);

    const result = await call({
      source_path: `/${FS}/notes/todo.md`,
      destination_path: `/${OTHER_FS}/todo.md`,
    });

    expect(result).toMatchObject({ ok: false, code: "invalid_move" });
    expect((result as { error: string }).error).toContain("different filesystems");
    expect(movePath).not.toHaveBeenCalled();
  });

  it.each([
    [`/${FS}`, `/${FS}/a`],
    [`/${FS}/a`, `/${FS}`],
    [`/${FS}/a`, `/${FS}/a`],
    [`/${FS}/a`, `/${FS}/a/b`],
  ])("refuses to move %s to %s", async (source_path, destination_path) => {
    const result = await call({ source_path, destination_path });

    expect(result).toMatchObject({ ok: false, code: "invalid_move" });
    expect(movePath).not.toHaveBeenCalled();
    expect(revision()).toBe(0);
  });

  it("allows a destination that only starts with the source's name", async () => {
    movePath.mockResolvedValue({ source_path: "/a", destination_path: "/ab", type: "folder" });

    expect(await call({ source_path: `/${FS}/a`, destination_path: `/${FS}/ab` })).toMatchObject({ ok: true });
  });

  it("returns the API's failure when something is at the destination", async () => {
    movePath.mockRejectedValue(
      apiError(409, "destination_exists", 'A file or folder already exists at the destination path. {"path": "/archive/todo.md"}')
    );

    const result = await call({
      source_path: `/${FS}/notes/todo.md`,
      destination_path: `/${FS}/archive/todo.md`,
    });

    expect(result).toEqual({
      ok: false,
      error: `could not move /${FS}/notes/todo.md to /${FS}/archive/todo.md: A file or folder already exists at the destination path. {"path":"/${FS}/archive/todo.md"}`,
      code: "destination_exists",
    });
    expect(revision()).toBe(0);
  });

  it.each([
    [{ destination_path: `/${FS}/b` }, "`source_path`"],
    [{ source_path: null, destination_path: `/${FS}/b` }, "`source_path`"],
    [{ source_path: `/${FS}/a` }, "`destination_path`"],
    [{ source_path: `/${FS}/a`, destination_path: "" }, "`destination_path`"],
  ])("rejects %j", async (args, missing) => {
    const result = await call(args);

    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
    expect((result as { error: string }).error).toContain(missing);
    expect(movePath).not.toHaveBeenCalled();
  });
});

// --- The manifest fragment ---------------------------------------------------------

interface FragmentTool {
  name: string;
  description: string;
  input_schema: {
    type: string;
    properties: Record<string, { type?: string | string[]; description?: string }>;
    required: string[];
    additionalProperties: boolean;
  };
  is_client_side_tool: boolean;
}

// vitest runs from the repo root.
const fragment = JSON.parse(
  readFileSync(path.join(process.cwd(), "src/lib/aj/manifest/filesystems.json"), "utf8")
) as { tools: Record<string, FragmentTool>; prompt_reference: string[] };

describe("the filesystems manifest fragment", () => {
  const handlerNames = Object.keys(handlers).sort();

  it("declares exactly the tools that have a handler, and none that deletes", () => {
    expect(Object.keys(fragment.tools).sort()).toEqual(handlerNames);
    expect(handlerNames).toEqual([
      "create_filesystem",
      "create_filesystem_folder",
      "edit_filesystem_file",
      "move_filesystem_path",
      "read_filesystem_path",
      "write_filesystem_file",
    ]);
    expect(handlerNames.filter((name) => /delete|remove/.test(name))).toEqual([]);
  });

  it("follows the manifest's schema rules", () => {
    for (const [id, tool] of Object.entries(fragment.tools)) {
      expect(tool.name, id).toBe(id);
      expect(tool.description.length, id).toBeGreaterThan(40);
      expect(tool.is_client_side_tool, id).toBe(true);
      expect(tool).not.toHaveProperty("code");
      const schema = tool.input_schema;
      expect(schema.type, id).toBe("object");
      expect(schema.additionalProperties, id).toBe(false);
      for (const name of schema.required) expect(Object.keys(schema.properties), id).toContain(name);
      for (const [name, property] of Object.entries(schema.properties)) {
        expect((property.description ?? "").length, `${id}.${name}`).toBeGreaterThan(20);
        if (schema.required.includes(name)) {
          expect(property.type, `${id}.${name}`).not.toContain("null");
        } else {
          // A model that fills in every argument sends null for the ones it omits.
          expect(Array.isArray(property.type), `${id}.${name}`).toBe(true);
          expect(property.type, `${id}.${name}`).toContain("null");
        }
      }
    }
  });

  it("says of every tool whether it takes effect at once, and what a failure looks like", () => {
    for (const [id, tool] of Object.entries(fragment.tools)) {
      if (id === "read_filesystem_path") {
        expect(tool.description, id).toContain("Changes nothing");
      } else {
        expect(tool.description, id).toContain("Takes effect immediately");
      }
      expect(tool.description, id).toContain("ok: false");
      expect(tool.description, id).toMatch(/\breturns\b/i);
    }
  });

  it("tells the model how a cut file is marked and how to continue", () => {
    const description = fragment.tools.read_filesystem_path.description;
    expect(description).toContain("[truncated: first N of M characters shown]");
    expect(description).toContain("next_offset");
    expect(description).toContain(FILESYSTEM_READ_LIMITS.fileChars.toLocaleString("en-US"));
    expect(description).toContain(`${FILESYSTEM_READ_LIMITS.folderChildren} children`);
  });

  it("carries the platform's canonical edits schema unchanged", () => {
    expect(fragment.tools.edit_filesystem_file.input_schema.properties.edits).toEqual(
      JSON.parse(JSON.stringify(EDITS_SCHEMA))
    );
  });

  it("declares, for each tool, exactly the arguments its handler reads", async () => {
    const node = {
      type: "file",
      path: "/a.md",
      name: "a.md",
      parent_path: "/",
      content: "x",
      size_bytes: 1,
      created_at: 1,
      updated_at: 2,
    };
    createFilesystem.mockResolvedValue(filesystem());
    getNode.mockResolvedValue(node);
    createFolder.mockResolvedValue({ type: "folder", path: "/a", description: "d" });
    createFile.mockResolvedValue(node);
    updateFile.mockResolvedValue(node);
    movePath.mockResolvedValue({ source_path: "/a.md", destination_path: "/b.md", type: "file" });

    const complete: { [K in keyof FilesystemTools]: FilesystemTools[K]["args"] } = {
      create_filesystem: { name: "n", description: "d" },
      read_filesystem_path: { path: `/${FS}/a.md`, offset: 0 },
      create_filesystem_folder: { path: `/${FS}/a`, description: "d", create_parents: false },
      write_filesystem_file: { path: `/${FS}/a.md`, content: "x", create_parents: false },
      edit_filesystem_file: {
        path: `/${FS}/a.md`,
        edits: [{ operation: "replace", target: "x", content: "y" }],
      },
      move_filesystem_path: {
        source_path: `/${FS}/a.md`,
        destination_path: `/${FS}/b.md`,
        create_parents: false,
      },
    };

    for (const id of Object.keys(complete) as Array<keyof FilesystemTools>) {
      const read = new Set<string>();
      const args = new Proxy(complete[id] as Record<string, unknown>, {
        get(target, key) {
          if (typeof key === "string") read.add(key);
          return target[key as string];
        },
      });
      const run = handlers[id] as (a: unknown, c: unknown) => Promise<{ ok: boolean }> | { ok: boolean };

      const result = await run(args, ctx(id));

      expect(result.ok, id).toBe(true);
      expect([...read].sort(), id).toEqual(Object.keys(fragment.tools[id].input_schema.properties).sort());
      expect(Object.keys(complete[id]).sort(), id).toEqual([...read].sort());
    }
  });

  it("has one prompt reference line per tool, with the tool's arguments", () => {
    expect(fragment.prompt_reference).toHaveLength(Object.keys(fragment.tools).length);
    for (const [id, tool] of Object.entries(fragment.tools)) {
      const schema = tool.input_schema;
      const signature = Object.keys(schema.properties)
        .map((name) => (schema.required.includes(name) ? name : `${name}?`))
        .join(", ");
      const line = fragment.prompt_reference.find((l) => l.startsWith(`- \`${id}(`));
      expect(line, id).toBeDefined();
      expect(line!.startsWith(`- \`${id}(${signature})\`: `), id).toBe(true);
    }
  });

  it("puts nothing in backticks in the prompt reference but the tools themselves", () => {
    // The prompt test reads every `name` or `name(args)` in backticks as a
    // tool attached to Aj.
    const listed = fragment.prompt_reference.flatMap((line) =>
      [...line.matchAll(/`([a-z][a-z0-9_]*)(?:\([^`]*\))?`/g)].map((m) => m[1])
    );
    expect(listed.sort()).toEqual(handlerNames);
    for (const line of fragment.prompt_reference) {
      expect((line.match(/`/g) ?? []).length, line).toBe(2);
    }
  });
});
