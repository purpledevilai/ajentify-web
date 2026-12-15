import {
  TextEditError,
  applyEdits,
  type EditOperation,
  type EditSummary,
  type ToolHandlers,
} from "@ajentify/chat";

import { filesystemsApi } from "@/lib/api/filesystems";
import { getErrorCode } from "@/lib/api/errors";
import { excerptText } from "@/lib/filesystems/excerpt";
import {
  ROOT_PATH,
  externalPath,
  isSameOrDescendant,
  splitExternalPath,
  toInternalPath,
  validateInternalPath,
} from "@/lib/filesystems/paths";
import { filesystemsActions, useFilesystemsStore } from "@/lib/stores/filesystems-store";
import { useOrgStore } from "@/lib/stores/org-store";
import { toFilesystemSummary, type FilesystemSummary } from "@/lib/aj/summaries";
import {
  apiFailure,
  boolArg,
  fail,
  ok,
  stringArg,
  stringListArg,
  textArg,
  type AjToolDeps,
  type AjToolFailure,
  type AjToolOk,
} from "@/lib/aj/tool-result";
import type { ApiFilesystem, ApiFilesystemNode, FilesystemNodeType } from "@/types/api";

// --- Aj's filesystem tools -------------------------------------------------------
// A filesystem is the platform's memory: a tree of described folders and text
// files. These tools let Aj create one and fill it from any page, without
// moving the user. Every path is the agent-facing form, the one agents use
// and `list_filesystems` returns as `root_path`: `/<filesystem_id>` is the
// root, `/<filesystem_id>/notes/todo.md` a file. The REST client takes the
// path inside the filesystem (root `/`), so each handler converts on the way
// in and on the way out. No tool here deletes.

/** read_filesystem_path's bounds. With them a result stays under about 30 KB. */
export const FILESYSTEM_READ_LIMITS = {
  /** Characters of a file's content per call. */
  fileChars: 20_000,
  /** Children of a folder per call. */
  folderChildren: 200,
  /** One child folder's description in a folder listing. */
  childDescriptionChars: 300,
} as const;

/** The longest name the 'New filesystem' form takes. */
const FILESYSTEM_NAME_MAX_CHARS = 120;

export interface CreateFilesystemArgs {
  name?: string | null;
  /** Also the description of the root folder. */
  description?: string | null;
}

export interface ReadFilesystemPathArgs {
  path?: string | null;
  /** A file: the character to start from. A folder: the index of the first child. Default 0. */
  offset?: number | null;
}

export interface CreateFilesystemFolderArgs {
  path?: string | null;
  description?: string | null;
  /** Create the folders above it that do not exist yet. */
  create_parents?: boolean | null;
}

export interface WriteFilesystemFileArgs {
  path?: string | null;
  /** The whole text of the file. */
  content?: string | null;
  create_parents?: boolean | null;
}

export interface EditFilesystemFileArgs {
  path?: string | null;
  edits?: EditOperation[] | null;
}

export interface MoveFilesystemPathArgs {
  source_path?: string | null;
  destination_path?: string | null;
  create_parents?: boolean | null;
}

export interface FilesystemChildEntry {
  path: string;
  name: string;
  type: FilesystemNodeType;
  /** Folders only. */
  description?: string;
  /** Files only. */
  size_bytes?: number;
}

/** A failed anchored edit also says which edit failed and, when ambiguous, where it matched. */
export type EditFilesystemFileFailure = AjToolFailure & { details?: Record<string, unknown> };

export type CreateFilesystemResult = AjToolOk<{ filesystem: FilesystemSummary }> | AjToolFailure;

export type ReadFilesystemPathResult =
  | AjToolOk<{
      type: "folder";
      path: string;
      description: string;
      children: FilesystemChildEntry[];
      /** Every child of the folder, returned or not. */
      child_count: number;
      /** Index of the next child to ask for; null when the last one was returned. */
      next_offset: number | null;
    }>
  | AjToolOk<{
      type: "file";
      path: string;
      content: string;
      size_bytes: number;
      updated_at: number;
      /** Length of the whole content, in the characters `offset` counts. */
      total_chars: number;
      offset: number;
      /** Character to continue from; null when the content was returned to its end. */
      next_offset: number | null;
    }>
  | AjToolFailure;

export type CreateFilesystemFolderResult =
  | AjToolOk<{
      folder: { path: string; description: string };
      /** false when the folder existed and only its description was updated. */
      created: boolean;
      /** Folders above it made by this call; they have no description yet. */
      parents_created?: string[];
    }>
  | AjToolFailure;

export type WriteFilesystemFileResult =
  | AjToolOk<{
      file: { path: string; size_bytes: number; updated_at: number };
      /** false when the file existed and its content was replaced. */
      created: boolean;
      parents_created?: string[];
    }>
  | AjToolFailure;

export type EditFilesystemFileResult =
  | AjToolOk<{
      file: { path: string; size_bytes: number; updated_at: number };
      summary: EditSummary;
    }>
  | EditFilesystemFileFailure;

export type MoveFilesystemPathResult =
  | AjToolOk<{
      source_path: string;
      destination_path: string;
      type: FilesystemNodeType;
      parents_created?: string[];
    }>
  | AjToolFailure;

export type FilesystemTools = {
  create_filesystem: { args: CreateFilesystemArgs; result: CreateFilesystemResult };
  read_filesystem_path: { args: ReadFilesystemPathArgs; result: ReadFilesystemPathResult };
  create_filesystem_folder: { args: CreateFilesystemFolderArgs; result: CreateFilesystemFolderResult };
  write_filesystem_file: { args: WriteFilesystemFileArgs; result: WriteFilesystemFileResult };
  edit_filesystem_file: { args: EditFilesystemFileArgs; result: EditFilesystemFileResult };
  move_filesystem_path: { args: MoveFilesystemPathArgs; result: MoveFilesystemPathResult };
};

// --- Paths -----------------------------------------------------------------------

function noOrganization(): AjToolFailure {
  return fail(
    "no organization is active in the dashboard; the user opens one on /app.",
    "no_organization"
  );
}

const PATH_FORM =
  "A path starts with a filesystem's root_path, as list_filesystems returns it: '/<filesystem_id>' is the root folder and '/<filesystem_id>/notes/todo.md' a file in it.";

interface Target {
  ok: true;
  filesystem: ApiFilesystem;
  /** The path inside the filesystem, as the REST client takes it. */
  internal: string;
  /** The same path in the agent-facing form, normalised. */
  path: string;
  isRoot: boolean;
}

/** An integer argument of at least 0; 0 when it is absent or not a number. */
function offsetArg(value: unknown): number {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;
  return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0;
}

/**
 * The active organization's filesystem with this id; null when it has none.
 * A list loaded earlier can predate a filesystem made in another tab or by an
 * agent, so a miss on a cached list is checked against a fresh one.
 */
async function findFilesystem(filesystemId: string): Promise<ApiFilesystem | null> {
  const store = useFilesystemsStore.getState();
  const cached = store.loaded;
  const byId = (rows: ApiFilesystem[]) => rows.find((f) => f.filesystem_id === filesystemId) ?? null;
  const found = byId(await store.ensureLoaded());
  if (found || !cached) return found;
  return byId(await store.refresh());
}

/**
 * Reads a path argument: the agent-facing form, its filesystem one of the
 * active organization's. Checked here, before any request, so a path the
 * model wrote in another form is answered with how to write it.
 */
async function resolveTarget(tool: string, argName: string, raw: unknown): Promise<Target | AjToolFailure> {
  if (!useOrgStore.getState().activeOrgId) return noOrganization();
  const given = stringArg(raw);
  if (!given) {
    return fail(`${tool} is missing a \`${argName}\` argument. ${PATH_FORM}`, "invalid_arguments");
  }
  const split = splitExternalPath(given);
  if (!split) {
    return fail(`\`${argName}\` '${given}' does not name a filesystem. ${PATH_FORM}`, "invalid_arguments");
  }
  const valid = validateInternalPath(split.path, { allowRoot: true });
  if (!valid.ok) {
    return fail(`\`${argName}\` '${given}' is not a valid path: ${valid.error} ${PATH_FORM}`, "invalid_arguments");
  }

  let filesystem: ApiFilesystem | null;
  try {
    filesystem = await findFilesystem(split.filesystemId);
  } catch (err) {
    return apiFailure(err, "could not load the organization's filesystems");
  }
  if (!filesystem) {
    return fail(
      `\`${argName}\` '${given}': no filesystem with id '${split.filesystemId}' is in the active organization. ${PATH_FORM} Call list_filesystems for the root paths that exist.`,
      "not_found"
    );
  }
  return {
    ok: true,
    filesystem,
    internal: valid.path,
    path: externalPath(filesystem.filesystem_id, valid.path),
    isRoot: valid.path === ROOT_PATH,
  };
}

// --- Failures --------------------------------------------------------------------

/**
 * A failed request as a tool failure. The filesystem API names each failure
 * (`parent_not_found`, `destination_exists`, `file_too_large`...), which says
 * more than the HTTP status, so that name is the code when there is one. Its
 * message can end in a JSON object of details whose `path` is internal; it is
 * rewritten to the form these tools take.
 */
function requestFailure(err: unknown, what: string, filesystemId: string): AjToolFailure {
  const failure = apiFailure(err, what);
  const details = failure.error.match(/ (\{[\s\S]*\})$/);
  let error = failure.error;
  if (details) {
    try {
      const parsed = JSON.parse(details[1]) as Record<string, unknown>;
      if (typeof parsed.path === "string" && parsed.path.startsWith("/")) {
        parsed.path = externalPath(filesystemId, toInternalPath(filesystemId, parsed.path));
        error = `${failure.error.slice(0, details.index)} ${JSON.stringify(parsed)}`;
      }
    } catch {
      // Not JSON after all: the message stays as the API wrote it.
    }
  }
  return fail(error, getErrorCode(err) ?? failure.code);
}

/** The folders a `create_parents` call made, in the agent-facing form. */
function parentsCreated(response: unknown, filesystemId: string): { parents_created?: string[] } {
  const paths = stringListArg((response as { parents_created?: unknown } | null)?.parents_created);
  if (!paths || paths.length === 0) return {};
  return { parents_created: paths.map((p) => externalPath(filesystemId, p)) };
}

// --- Handlers --------------------------------------------------------------------

async function createFilesystem(args: CreateFilesystemArgs | undefined): Promise<CreateFilesystemResult> {
  if (!useOrgStore.getState().activeOrgId) return noOrganization();
  const name = stringArg(args?.name);
  const description = stringArg(args?.description);
  if (!name) {
    return fail(
      "create_filesystem is missing a `name` argument: a short name the user will recognise it by.",
      "invalid_arguments"
    );
  }
  if (name.length > FILESYSTEM_NAME_MAX_CHARS) {
    return fail(
      `\`name\` is ${name.length} characters long; a filesystem's name has at most ${FILESYSTEM_NAME_MAX_CHARS}. Put the detail in \`description\`.`,
      "invalid_arguments"
    );
  }
  if (!description) {
    return fail(
      "create_filesystem is missing a `description` argument. It is also the description of the root folder, which an agent reads first to learn what this filesystem holds.",
      "invalid_arguments"
    );
  }
  try {
    const filesystem = await filesystemsActions.create({ name, description });
    return ok({ filesystem: toFilesystemSummary(filesystem) });
  } catch (err) {
    return apiFailure(err, `could not create the filesystem '${name}'`);
  }
}

async function readFilesystemPath(args: ReadFilesystemPathArgs | undefined): Promise<ReadFilesystemPathResult> {
  const target = await resolveTarget("read_filesystem_path", "path", args?.path);
  if (!target.ok) return target;
  const filesystemId = target.filesystem.filesystem_id;
  const offset = offsetArg(args?.offset);
  const limits = FILESYSTEM_READ_LIMITS;

  let node: ApiFilesystemNode;
  try {
    node = await filesystemsApi.node(filesystemId, target.internal);
  } catch (err) {
    return requestFailure(err, `could not read ${target.path}`, filesystemId);
  }

  if (node.type === "folder") {
    const all = node.children ?? [];
    if (offset > 0 && offset >= all.length) {
      return fail(
        `\`offset\` ${offset} is past the end: the folder ${target.path} has ${all.length} children, indexes 0 to ${Math.max(0, all.length - 1)}.`,
        "invalid_arguments"
      );
    }
    const page = all.slice(offset, offset + limits.folderChildren);
    const reached = offset + page.length;
    return ok({
      type: "folder" as const,
      path: target.path,
      description: node.description ?? "",
      children: page.map((child): FilesystemChildEntry => ({
        path: externalPath(filesystemId, child.path),
        name: child.name,
        type: child.type,
        ...(child.type === "folder"
          ? { description: excerptText(child.description ?? "", limits.childDescriptionChars).text }
          : { size_bytes: child.size_bytes ?? 0 }),
      })),
      child_count: all.length,
      next_offset: reached < all.length ? reached : null,
    });
  }

  const content = node.content ?? "";
  if (offset > 0 && offset >= content.length) {
    return fail(
      `\`offset\` ${offset} is past the end: the file ${target.path} has ${content.length} characters.`,
      "invalid_arguments"
    );
  }
  const piece = excerptText(content, limits.fileChars, offset);
  return ok({
    type: "file" as const,
    path: target.path,
    content: piece.text,
    size_bytes: node.size_bytes,
    updated_at: node.updated_at,
    total_chars: content.length,
    offset,
    next_offset: piece.nextOffset,
  });
}

async function createFilesystemFolder(
  args: CreateFilesystemFolderArgs | undefined
): Promise<CreateFilesystemFolderResult> {
  const target = await resolveTarget("create_filesystem_folder", "path", args?.path);
  if (!target.ok) return target;
  const filesystemId = target.filesystem.filesystem_id;
  const description = stringArg(args?.description);
  if (!description) {
    return fail(
      "create_filesystem_folder is missing a `description` argument. An agent chooses which folder to open by its description, so say what belongs in this one.",
      "invalid_arguments"
    );
  }

  // The root folder always exists; its description is the filesystem's.
  if (target.isRoot) {
    try {
      const updated = await filesystemsActions.update(filesystemId, { description });
      filesystemsActions.contentsChanged(filesystemId);
      return ok({ folder: { path: target.path, description: updated.description }, created: false });
    } catch (err) {
      return requestFailure(err, `could not update the description of ${target.path}`, filesystemId);
    }
  }

  try {
    const created = await filesystemsApi.createFolder(filesystemId, {
      path: target.internal,
      description,
      create_parents: boolArg(args?.create_parents) || undefined,
    });
    filesystemsActions.contentsChanged(filesystemId);
    return ok({
      folder: { path: target.path, description: created.description ?? description },
      created: true,
      ...parentsCreated(created, filesystemId),
    });
  } catch (err) {
    if (getErrorCode(err) !== "already_exists") {
      return requestFailure(err, `could not create the folder ${target.path}`, filesystemId);
    }
  }

  // Something is at the path already: a folder takes the new description.
  try {
    const updated = await filesystemsApi.updateFolder(filesystemId, {
      path: target.internal,
      description,
    });
    filesystemsActions.contentsChanged(filesystemId);
    return ok({
      folder: { path: target.path, description: updated.description ?? description },
      created: false,
    });
  } catch (err) {
    if (getErrorCode(err) === "not_a_folder") {
      return fail(
        `${target.path} is a file, so no folder can be created there. Choose another path, or move the file first with move_filesystem_path.`,
        "not_a_folder"
      );
    }
    return requestFailure(
      err,
      `the folder ${target.path} exists, but its description could not be updated`,
      filesystemId
    );
  }
}

async function writeFilesystemFile(
  args: WriteFilesystemFileArgs | undefined
): Promise<WriteFilesystemFileResult> {
  const target = await resolveTarget("write_filesystem_file", "path", args?.path);
  if (!target.ok) return target;
  const filesystemId = target.filesystem.filesystem_id;
  if (target.isRoot) {
    return fail(
      `\`path\` '${target.path}' is the filesystem's root folder. Give the path of a file in it, for example '${target.path}/notes.md'.`,
      "invalid_arguments"
    );
  }
  // A model sends "" for an argument it leaves out, and a file written from
  // that would silently lose its content.
  const content = textArg(args?.content);
  if (content === null || content.trim() === "") {
    return fail(
      "write_filesystem_file is missing a `content` argument: the whole text of the file. Nothing was written. To change part of an existing file, use edit_filesystem_file.",
      "invalid_arguments"
    );
  }

  try {
    const created = await filesystemsApi.createFile(filesystemId, {
      path: target.internal,
      content,
      create_parents: boolArg(args?.create_parents) || undefined,
    });
    filesystemsActions.contentsChanged(filesystemId);
    return ok({
      file: { path: target.path, size_bytes: created.size_bytes, updated_at: created.updated_at },
      created: true,
      ...parentsCreated(created, filesystemId),
    });
  } catch (err) {
    if (getErrorCode(err) !== "already_exists") {
      return requestFailure(err, `could not create the file ${target.path}`, filesystemId);
    }
  }

  // Something is at the path already: a file takes the new content.
  try {
    const updated = await filesystemsApi.updateFile(filesystemId, {
      path: target.internal,
      content,
    });
    filesystemsActions.contentsChanged(filesystemId);
    return ok({
      file: { path: target.path, size_bytes: updated.size_bytes, updated_at: updated.updated_at },
      created: false,
    });
  } catch (err) {
    if (getErrorCode(err) === "not_a_file") {
      return fail(
        `${target.path} is a folder, so no file can be written there. Give the path of a file inside it, for example '${target.path}/notes.md'.`,
        "not_a_file"
      );
    }
    return requestFailure(err, `could not replace the content of ${target.path}`, filesystemId);
  }
}

async function editFilesystemFile(
  args: EditFilesystemFileArgs | undefined
): Promise<EditFilesystemFileResult> {
  const target = await resolveTarget("edit_filesystem_file", "path", args?.path);
  if (!target.ok) return target;
  const filesystemId = target.filesystem.filesystem_id;
  const edits = args?.edits;
  if (!Array.isArray(edits) || edits.length === 0) {
    return fail(
      "edit_filesystem_file is missing an `edits` argument: a list of at least one edit, each with an `operation` and the exact existing text it applies to. Nothing was changed.",
      "empty_edits"
    );
  }

  const notAFile = fail(
    `${target.path} is a folder, not a file. edit_filesystem_file changes the text of a file; a folder's description is set with create_filesystem_folder.`,
    "not_a_file"
  );
  if (target.isRoot) return notAFile;

  let node: ApiFilesystemNode;
  try {
    node = await filesystemsApi.node(filesystemId, target.internal);
  } catch (err) {
    return requestFailure(err, `could not read ${target.path}`, filesystemId);
  }
  if (node.type !== "file") return notAFile;

  let edited: { text: string; summary: EditSummary };
  try {
    edited = applyEdits(node.content ?? "", edits);
  } catch (err) {
    if (!(err instanceof TextEditError)) {
      return fail(`could not apply the edits to ${target.path}: ${(err as Error).message}`, "invalid_edit");
    }
    return {
      ...fail(
        `${err.message.replace("was not found in the text", "was not found in the file")} Nothing was changed in ${target.path}.`,
        err.code
      ),
      details: err.details,
    };
  }

  try {
    // The `updated_at` just read: if the file was saved by someone else in
    // between, the API refuses instead of overwriting their change.
    const updated = await filesystemsApi.updateFile(filesystemId, {
      path: target.internal,
      content: edited.text,
      expected_updated_at: node.updated_at,
    });
    filesystemsActions.contentsChanged(filesystemId);
    return ok({
      file: { path: target.path, size_bytes: updated.size_bytes, updated_at: updated.updated_at },
      summary: edited.summary,
    });
  } catch (err) {
    if (getErrorCode(err) === "conflict") {
      return fail(
        `${target.path} was changed by someone else while it was being edited, so nothing was written. Call edit_filesystem_file again: it starts from the file's current text.`,
        "conflict"
      );
    }
    return requestFailure(err, `could not save the edited ${target.path}`, filesystemId);
  }
}

async function moveFilesystemPath(
  args: MoveFilesystemPathArgs | undefined
): Promise<MoveFilesystemPathResult> {
  const source = await resolveTarget("move_filesystem_path", "source_path", args?.source_path);
  if (!source.ok) return source;
  const destination = await resolveTarget(
    "move_filesystem_path",
    "destination_path",
    args?.destination_path
  );
  if (!destination.ok) return destination;
  const filesystemId = source.filesystem.filesystem_id;

  if (destination.filesystem.filesystem_id !== filesystemId) {
    return fail(
      `\`source_path\` and \`destination_path\` are in different filesystems ('${filesystemId}' and '${destination.filesystem.filesystem_id}'). A move stays inside one filesystem. To copy a file to another one, read it with read_filesystem_path and write it there with write_filesystem_file.`,
      "invalid_move"
    );
  }
  if (source.isRoot || destination.isRoot) {
    const root = externalPath(filesystemId, ROOT_PATH);
    return fail(
      `'${root}' is the filesystem's root folder, which cannot be moved or replaced. Both paths name a file or folder inside it; the destination is the full new path, for example '${root}/archive/notes.md'.`,
      "invalid_move"
    );
  }
  if (isSameOrDescendant(source.internal, destination.internal)) {
    return fail(
      source.internal === destination.internal
        ? `\`destination_path\` is the same as \`source_path\` ('${source.path}'); nothing was moved.`
        : `\`destination_path\` '${destination.path}' is inside \`source_path\` '${source.path}'; a folder cannot be moved into itself.`,
      "invalid_move"
    );
  }

  try {
    const moved = await filesystemsApi.move(filesystemId, {
      source_path: source.internal,
      destination_path: destination.internal,
      create_parents: boolArg(args?.create_parents) || undefined,
    });
    filesystemsActions.contentsChanged(filesystemId);
    return ok({
      source_path: externalPath(filesystemId, moved.source_path),
      destination_path: externalPath(filesystemId, moved.destination_path),
      type: moved.type,
      ...parentsCreated(moved, filesystemId),
    });
  } catch (err) {
    return requestFailure(err, `could not move ${source.path} to ${destination.path}`, filesystemId);
  }
}

/**
 * A handler never throws: a thrown error reaches the model as an opaque
 * failure. Each one returns its own failures; this catches what none of them
 * expected (a response that is not the shape the API documents).
 */
function neverThrows<A, R>(tool: string, run: (args: A) => Promise<R>) {
  return async (args: A): Promise<R | AjToolFailure> => {
    try {
      return await run(args);
    } catch (err) {
      const message = err instanceof Error ? err.message : "unknown error";
      return fail(
        `${tool} failed unexpectedly: ${message}. Whether anything changed is not known: read it back before trying again.`,
        "internal_error"
      );
    }
  };
}

/**
 * Aj's filesystem tools, keyed by the tool names in the manifest
 * (`src/lib/aj/manifest/filesystems.json`). None of them navigates, so the
 * shell's dependencies go unused.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- every tools module takes the shell's dependencies
export function createFilesystemToolHandlers(deps: AjToolDeps): ToolHandlers<FilesystemTools> {
  return {
    create_filesystem: neverThrows("create_filesystem", createFilesystem),
    read_filesystem_path: neverThrows("read_filesystem_path", readFilesystemPath),
    create_filesystem_folder: neverThrows("create_filesystem_folder", createFilesystemFolder),
    write_filesystem_file: neverThrows("write_filesystem_file", writeFilesystemFile),
    edit_filesystem_file: neverThrows("edit_filesystem_file", editFilesystemFile),
    move_filesystem_path: neverThrows("move_filesystem_path", moveFilesystemPath),
  };
}
