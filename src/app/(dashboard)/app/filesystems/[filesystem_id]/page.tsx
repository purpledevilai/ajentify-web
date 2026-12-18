"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ChevronLeft,
  Download,
  FolderInput,
  FolderTree,
  RotateCw,
} from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { useDoPageAction, useGetPageData } from "@ajentify/chat";
import { Button } from "@/components/primitives/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ConfirmDialog } from "@/components/blocks/confirm-dialog";
import { FilesystemImportDialog } from "@/components/blocks/filesystem-import-dialog";
import { ExplorerTree } from "@/components/blocks/filesystem-explorer/explorer-tree";
import { FolderView } from "@/components/blocks/filesystem-explorer/folder-view";
import { FileView } from "@/components/blocks/filesystem-explorer/file-view";
import { PathBreadcrumb } from "@/components/blocks/filesystem-explorer/path-breadcrumb";
import {
  PathDialog,
  type PathDialogSubmit,
} from "@/components/blocks/filesystem-explorer/path-dialog";
import type { NodeActions } from "@/components/blocks/filesystem-explorer/node-actions-menu";
import { useIsMobile } from "@/lib/hooks/use-media-query";
import { filesystemsApi } from "@/lib/api/filesystems";
import { ApiError, getErrorCode, getErrorMessage } from "@/lib/api/errors";
import {
  downloadBytes,
  exportFilesystem,
  type ImportResult,
} from "@/lib/filesystems/archive";
import {
  useFilesystemRevision,
  useFilesystemsStore,
  filesystemsActions,
} from "@/lib/stores/filesystems-store";
import { excerptText } from "@/lib/filesystems/excerpt";
import {
  ROOT_PATH,
  externalPath,
  isSameOrDescendant,
  joinPath,
  parentPath,
  rebasePath,
  toInternalPath,
  validateInternalPath,
} from "@/lib/filesystems/paths";
import {
  ancestorPaths,
  buildTree,
  countDescendants,
  type FilesystemTree,
  type TreeNode,
} from "@/lib/filesystems/tree";
import { fail, stringArg, waitingForUser } from "@/lib/aj/tool-result";
import type { GetFilesystemTreeResponse } from "@/types/api";

/** How much of the page Aj is given on each read of its state. */
const AJ_STATE_LIMITS = {
  /** Rows of `nodes`; `node_count` says how many there are. */
  nodes: 100,
  /** Characters of the selected file's text. */
  fileChars: 4_000,
} as const;

export default function FilesystemExplorerPage() {
  const params = useParams<{ filesystem_id: string }>();
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-96 w-full" />
        </div>
      }
    >
      {/* Keyed so all explorer state resets when the id changes. */}
      <FilesystemExplorer key={params.filesystem_id} />
    </Suspense>
  );
}

type PathDialogState =
  | { kind: "new-folder" | "new-file"; parent: TreeNode }
  | { kind: "move"; node: TreeNode };

function FilesystemExplorer() {
  const params = useParams<{ filesystem_id: string }>();
  const filesystemId = params.filesystem_id;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const isMobile = useIsMobile();

  const selectedPath = useMemo(() => {
    const raw = searchParams.get("path");
    if (!raw) return ROOT_PATH;
    const v = validateInternalPath(raw, { allowRoot: true });
    return v.ok ? v.path : ROOT_PATH;
  }, [searchParams]);

  // --- Tree ----------------------------------------------------------------
  const [treeData, setTreeData] = useState<GetFilesystemTreeResponse | null>(null);
  const [treeLoading, setTreeLoading] = useState(true);
  const [treeError, setTreeError] = useState<{ message: string; notFound: boolean } | null>(null);
  const treeSeq = useRef(0);

  // All state updates happen in promise callbacks (never synchronously), so
  // the mount effect can call this directly; `refreshTree` additionally flips
  // the loading flag for user-triggered refreshes.
  const runTreeFetch = useCallback(
    (seq: number) =>
      filesystemsApi.tree(filesystemId).then(
        (res) => {
          if (seq !== treeSeq.current) return;
          setTreeData(res);
          setTreeError(null);
          setTreeLoading(false);
          // Keep the list store's copy in sync with the tree's name/description.
          const store = useFilesystemsStore.getState();
          const inStore = store.data.find((f) => f.filesystem_id === filesystemId);
          if (
            inStore &&
            (inStore.name !== res.name || inStore.description !== res.description)
          ) {
            store.upsert({ ...inStore, name: res.name, description: res.description });
          }
        },
        (err: unknown) => {
          if (seq !== treeSeq.current) return;
          const status = err instanceof ApiError ? err.status : 0;
          setTreeError({
            message: getErrorMessage(err, "Failed to load filesystem"),
            notFound: status === 404 || status === 403,
          });
          setTreeLoading(false);
        }
      ),
    [filesystemId]
  );

  const refreshTree = useCallback(() => {
    setTreeLoading(true);
    return runTreeFetch(++treeSeq.current);
  }, [runTreeFetch]);

  useEffect(() => {
    if (!filesystemId || filesystemId === "_") return;
    void runTreeFetch(++treeSeq.current);
  }, [filesystemId, runTreeFetch]);

  // One of Aj's filesystem tools changed this filesystem while the page is
  // open: reload the tree, without the spinner of a refresh the user asked for.
  const toolRevision = useFilesystemRevision(filesystemId);
  const seenToolRevision = useRef(toolRevision);
  useEffect(() => {
    if (toolRevision === seenToolRevision.current) return;
    seenToolRevision.current = toolRevision;
    void runTreeFetch(++treeSeq.current);
  }, [toolRevision, runTreeFetch]);

  const tree: FilesystemTree | null = useMemo(
    () =>
      treeData
        ? buildTree(treeData.nodes, {
            name: treeData.name,
            description: treeData.description,
          })
        : null,
    [treeData]
  );

  const selectedNode: TreeNode | null = tree
    ? (tree.byPath.get(selectedPath) ?? null)
    : null;

  const existingPaths = useMemo(
    () => new Set(tree ? tree.byPath.keys() : []),
    [tree]
  );

  // --- Expansion -------------------------------------------------------------
  // Ancestors of the selected path (and the selected folder itself) open
  // automatically. Done as a state adjustment during render — React's
  // sanctioned alternative to a setState-in-effect — keyed on selectedPath.
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [expandedFor, setExpandedFor] = useState<string | null>(null);
  const expandKey = `${selectedPath}|${selectedNode?.type ?? ""}`;
  if (expandedFor !== expandKey) {
    setExpandedFor(expandKey);
    const toOpen = [
      ...ancestorPaths(selectedPath),
      ...(selectedNode?.type === "folder" ? [selectedPath] : []),
    ];
    if (toOpen.some((p) => !expanded.has(p))) {
      const next = new Set(expanded);
      for (const p of toOpen) next.add(p);
      setExpanded(next);
    }
  }

  const toggleExpand = useCallback((path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  // --- Navigation + unsaved guard -------------------------------------------
  const fileDirtyRef = useRef(false);
  const [fileDirty, setFileDirty] = useState(false);
  const onDirtyChange = useCallback((d: boolean) => {
    fileDirtyRef.current = d;
    setFileDirty(d);
  }, []);
  // The open file's text as the editor shows it, for Aj's page state. A ref:
  // it changes on every keystroke and nothing on the page renders from it.
  const fileContentRef = useRef<string | null>(null);
  const onFileContentChange = useCallback((content: string | null) => {
    fileContentRef.current = content;
  }, []);

  const [mobileView, setMobileView] = useState<"tree" | "content">("tree");
  const [editOnOpen, setEditOnOpen] = useState<string | null>(null);

  const confirmDiscard = useCallback((): boolean => {
    if (!fileDirtyRef.current) return true;
    return window.confirm("You have unsaved changes. Discard them?");
  }, []);

  const navigateTo = useCallback(
    (path: string, opts: { replace?: boolean; force?: boolean } = {}) => {
      if (path !== selectedPath && !opts.force && !confirmDiscard()) return;
      fileDirtyRef.current = false;
      setEditOnOpen((cur) => (cur === path ? cur : null));
      const sp = new URLSearchParams();
      if (path !== ROOT_PATH) sp.set("path", path);
      const href = sp.size > 0 ? `${pathname}?${sp.toString()}` : pathname;
      if (opts.replace) router.replace(href);
      else router.push(href);
      setMobileView("content");
    },
    [selectedPath, confirmDiscard, pathname, router]
  );

  useEffect(() => {
    function handler(e: BeforeUnloadEvent) {
      if (fileDirtyRef.current) {
        e.preventDefault();
        e.returnValue = "";
      }
    }
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, []);

  // If the URL points at a path that no longer exists (deleted / moved), fall
  // back to the nearest existing ancestor.
  useEffect(() => {
    if (!tree || treeLoading || selectedNode) return;
    let p = selectedPath;
    while (p !== ROOT_PATH && !tree.byPath.has(p)) p = parentPath(p);
    fileDirtyRef.current = false;
    router.replace(p === ROOT_PATH ? pathname : `${pathname}?path=${encodeURIComponent(p)}`);
  }, [tree, treeLoading, selectedNode, selectedPath, pathname, router]);

  // --- Search ------------------------------------------------------------------
  const [query, setQuery] = useState("");

  // --- Mutations -----------------------------------------------------------------
  const [pathDialog, setPathDialog] = useState<PathDialogState | null>(null);
  const [pendingDelete, setPendingDelete] = useState<TreeNode | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Internal folder path an "Import folder here" dialog targets; null = closed.
  const [importTarget, setImportTarget] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const nodeActions: NodeActions = useMemo(
    () => ({
      onNewFolder: (parent) => setPathDialog({ kind: "new-folder", parent }),
      onNewFile: (parent) => setPathDialog({ kind: "new-file", parent }),
      onImportHere: (folder) => setImportTarget(folder.path),
      onMove: (node) => setPathDialog({ kind: "move", node }),
      onDelete: (node) => setPendingDelete(node),
    }),
    []
  );

  // Header "Import folder": into the selected folder, or the selected file's parent.
  const importHerePath = selectedNode
    ? selectedNode.type === "folder"
      ? selectedNode.path
      : parentPath(selectedNode.path)
    : ROOT_PATH;

  async function onImportFinished({
    result,
    targetPath,
  }: {
    result: ImportResult;
    targetPath: string;
  }) {
    await refreshTree();
    // Not forced: if a dirty file is open, the normal discard prompt applies.
    if (targetPath !== selectedPath) navigateTo(targetPath);
    toast.success(
      `Imported ${result.folders.created} ${result.folders.created === 1 ? "folder" : "folders"} and ${result.files.created} ${result.files.created === 1 ? "file" : "files"} into ${targetPath}`
    );
  }

  async function exportZip() {
    if (!treeData || exporting) return;
    setExporting(true);
    const total = treeData.nodes.filter((n) => n.type === "file").length;
    const id = toast.loading(`Exporting… 0 / ${total} files`);
    try {
      const { bytes, filename } = await exportFilesystem(
        treeData,
        (path) =>
          filesystemsApi
            .node(filesystemId, path)
            .then((n) => (n.type === "file" ? n.content : "")),
        {
          onProgress: (p) =>
            toast.loading(`Exporting… ${p.done} / ${p.total} files`, { id }),
        }
      );
      downloadBytes(bytes, filename);
      toast.success(`Exported ${filename}`, { id });
    } catch (err) {
      toast.error(getErrorMessage(err, "Export failed"), { id });
    } finally {
      setExporting(false);
    }
  }

  async function submitPathDialog(values: PathDialogSubmit) {
    if (!pathDialog) return;
    if (pathDialog.kind === "new-folder") {
      await filesystemsApi.createFolder(filesystemId, {
        path: values.path,
        description: values.description,
        create_parents: values.createParents || undefined,
      });
      toast.success(`Created folder ${values.path}`);
      await refreshTree();
      navigateTo(values.path);
    } else if (pathDialog.kind === "new-file") {
      await filesystemsApi.createFile(filesystemId, {
        path: values.path,
        content: "",
        create_parents: values.createParents || undefined,
      });
      toast.success(`Created ${values.path}`);
      await refreshTree();
      setEditOnOpen(values.path);
      navigateTo(values.path);
    } else if (pathDialog.kind === "move") {
      const source = pathDialog.node.path;
      const res = await filesystemsApi.move(filesystemId, {
        source_path: source,
        destination_path: values.path,
        create_parents: values.createParents || undefined,
      });
      toast.success(`Moved to ${res.destination_path}`);
      await refreshTree();
      if (isSameOrDescendant(source, selectedPath)) {
        navigateTo(rebasePath(selectedPath, source, res.destination_path), {
          replace: true,
          force: true,
        });
      }
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const node = pendingDelete;
    const counts = countDescendants(node);
    const recursive = node.type === "folder" && counts.folders + counts.files > 0;
    setDeleting(true);
    try {
      const res = await filesystemsApi.deleteNode(filesystemId, node.path, recursive);
      const detail =
        node.type === "folder"
          ? ` (${res.deleted.folders} ${res.deleted.folders === 1 ? "folder" : "folders"}, ${res.deleted.files} ${res.deleted.files === 1 ? "file" : "files"})`
          : "";
      toast.success(`Deleted ${node.path}${detail}`);
      setPendingDelete(null);
      if (isSameOrDescendant(node.path, selectedPath)) {
        fileDirtyRef.current = false;
        navigateTo(parentPath(node.path), { replace: true, force: true });
      }
      await refreshTree();
    } catch (err) {
      if (getErrorCode(err) === "folder_not_empty") {
        toast.error("Folder is not empty — the tree was out of date. Refreshed; try again.");
        await refreshTree();
      } else {
        toast.error(getErrorMessage(err, "Failed to delete"));
      }
    } finally {
      setDeleting(false);
    }
  }

  async function saveFolderDescription(node: TreeNode, description: string) {
    try {
      if (node.path === ROOT_PATH) {
        await filesystemsActions.update(filesystemId, { description });
      } else {
        await filesystemsApi.updateFolder(filesystemId, { path: node.path, description });
      }
      toast.success("Description saved");
      await refreshTree();
    } catch (err) {
      toast.error(getErrorMessage(err, "Failed to save description"));
      throw err;
    }
  }

  async function saveFilesystemName(name: string) {
    try {
      await filesystemsActions.update(filesystemId, { name });
      toast.success("Filesystem renamed");
      await refreshTree();
    } catch (err) {
      toast.error(getErrorMessage(err, "Failed to rename filesystem"));
      throw err;
    }
  }

  const onFileSaved = useCallback(
    (f: { path: string; size_bytes: number; updated_at: number }) => {
      setTreeData((prev) =>
        prev
          ? {
              ...prev,
              nodes: prev.nodes.map((n) =>
                n.path === f.path
                  ? { ...n, size_bytes: f.size_bytes, updated_at: f.updated_at }
                  : n
              ),
            }
          : prev
      );
    },
    []
  );

  // --- Aj page hooks ---------------------------------------------------------------
  // Aj's filesystem tools name a node by its agent-facing path, the page by
  // the path inside the filesystem. The state gives both and the actions
  // take either.
  const PathArgs = useMemo(
    () =>
      z.object({
        path: z
          .string()
          .describe(
            "A node's `path` ('/projects/notes.md', root '/') or its `agent_path` ('/<filesystem_id>/projects/notes.md')."
          ),
      }),
    []
  );
  const SearchArgs = useMemo(() => z.object({ query: z.string() }), []);

  // The dialog that is open, for Aj: what it is about and whose move it is.
  const openDialog = useMemo(() => {
    const agentPath = (path: string) => externalPath(filesystemId, path);
    if (pendingDelete) {
      const counts = countDescendants(pendingDelete);
      const nonEmpty = pendingDelete.type === "folder" && counts.folders + counts.files > 0;
      return {
        kind: "confirm_delete",
        path: pendingDelete.path,
        agent_path: agentPath(pendingDelete.path),
        type: pendingDelete.type,
        ...(pendingDelete.type === "folder" ? { contains: counts } : {}),
        waiting_for: deleting
          ? "It is being deleted; the dialog closes when it is done."
          : `The user clicks ${nonEmpty ? "'Delete everything'" : "Delete"} to remove it, or Cancel to keep it.`,
      };
    }
    if (pathDialog?.kind === "move") {
      return {
        kind: "move",
        source_path: pathDialog.node.path,
        source_agent_path: agentPath(pathDialog.node.path),
        type: pathDialog.node.type,
        waiting_for: "The user types the destination path and clicks Move; or closes the dialog.",
      };
    }
    if (pathDialog) {
      const folder = pathDialog.kind === "new-folder";
      return {
        kind: folder ? "new_folder" : "new_file",
        parent_path: pathDialog.parent.path,
        parent_agent_path: agentPath(pathDialog.parent.path),
        waiting_for: folder
          ? "The user types the folder's path and description and clicks 'Create folder'; or closes the dialog."
          : "The user types the file's path and clicks 'Create file'; or closes the dialog.",
      };
    }
    if (importTarget !== null) {
      return {
        kind: "import_folder",
        target_path: importTarget,
        target_agent_path: agentPath(importTarget),
        waiting_for:
          "The user chooses a folder on their computer and clicks Import; or closes the dialog.",
      };
    }
    return null;
  }, [filesystemId, pendingDelete, deleting, pathDialog, importTarget]);

  useGetPageData(
    () => {
      const content = selectedNode?.type === "file" ? fileContentRef.current : null;
      return {
        data: {
          page: "filesystem_explorer",
          filesystem_id: filesystemId,
          name: treeData?.name,
          description: treeData?.description,
          agent_root_path: `/${filesystemId}`,
          selected_path: selectedPath,
          selected_agent_path: externalPath(filesystemId, selectedPath),
          selected_type: selectedNode?.type,
          selected_file_content:
            content === null ? null : excerptText(content, AJ_STATE_LIMITS.fileChars).text,
          file_has_unsaved_changes: fileDirty,
          search: query,
          node_count: treeData?.nodes.length ?? 0,
          nodes: (treeData?.nodes ?? []).slice(0, AJ_STATE_LIMITS.nodes).map((n) => ({
            path: n.path,
            agent_path: externalPath(filesystemId, n.path),
            type: n.type,
            description: n.description ?? undefined,
            size_bytes: n.size_bytes,
          })),
          open_dialog: openDialog,
          note: `A node has two paths. \`path\` is its path inside this filesystem (root '/'), as the page shows it. \`agent_path\` is the same node as agents and your filesystem tools name it: \`agent_root_path\` followed by \`path\`. This page's actions take either; the tools take only the agent path. \`nodes\` is the first ${AJ_STATE_LIMITS.nodes} of \`node_count\`, in path order; read_filesystem_path lists any folder in full. You change this filesystem yourself with the organization-wide tools create_filesystem_folder, write_filesystem_file, edit_filesystem_file and move_filesystem_path: they take effect immediately and this page reloads by itself. \`selected_file_content\` is the selected file's text as the page shows it, cut after ${AJ_STATE_LIMITS.fileChars} characters (read_filesystem_path returns all of it); it is null for a folder and while the file loads. When \`file_has_unsaved_changes\` is true the user is editing that file: \`selected_file_content\` then includes edits that are not saved, which the tools cannot see, and a tool that wrote or moved the same file would make the user's Save fail. Ask the user to save or discard first. delete_path only opens the confirmation dialog; nothing is deleted until the user confirms there. \`open_dialog\` is the dialog open on the page now, or null.`,
        },
        actions: {
          navigate_to_path: {
            description:
              "Select a folder or a file in the explorer, so the user sees it. Changes nothing in the filesystem. Refused while the open file has unsaved changes, which leaving it would discard.",
            argsSchema: z.toJSONSchema(PathArgs),
          },
          set_search: {
            description: "Search file/folder names and file contents; results replace the tree.",
            argsSchema: z.toJSONSchema(SearchArgs),
          },
          delete_path: {
            description:
              "Ask the user to delete a file, or a folder with everything in it: opens the confirmation dialog on the page naming it. Nothing is deleted until the user confirms there, and you cannot confirm for them; read the page state again to see whether it is gone. The root folder cannot be deleted here.",
            argsSchema: z.toJSONSchema(PathArgs),
          },
        },
      };
    },
    [filesystemId, treeData, selectedPath, selectedNode?.type, fileDirty, query, openDialog, PathArgs, SearchArgs]
  );

  useDoPageAction(
    async (key, args) => {
      if (key === "navigate_to_path") {
        const parsed = PathArgs.parse(args);
        const v = validateInternalPath(toInternalPath(filesystemId, parsed.path), {
          allowRoot: true,
        });
        if (!v.ok) return { ok: false, error: v.error };
        if (tree && !tree.byPath.has(v.path)) return { ok: false, error: "no such path" };
        // Leaving a file with unsaved edits asks the user in a browser prompt,
        // which blocks the whole tab, Aj's panel included. Aj does not cause it.
        if (v.path !== selectedPath && fileDirtyRef.current) {
          return fail(
            "the open file has unsaved changes, and selecting another path would discard them. Ask the user to save or discard them first.",
            "unsaved_changes"
          );
        }
        navigateTo(v.path);
        return { ok: true, path: v.path, agent_path: externalPath(filesystemId, v.path) };
      }
      if (key === "set_search") {
        const parsed = SearchArgs.parse(args);
        setQuery(parsed.query);
        return { ok: true };
      }
      if (key === "delete_path") {
        const given = stringArg((args as { path?: unknown } | null)?.path);
        if (!given) {
          return fail(
            "delete_path is missing a `path` argument: the `path` or `agent_path` of a node in `nodes`.",
            "invalid_arguments"
          );
        }
        const v = validateInternalPath(toInternalPath(filesystemId, given), { allowRoot: true });
        if (!v.ok) {
          return fail(`\`path\` '${given}' is not a valid path: ${v.error}`, "invalid_arguments");
        }
        if (v.path === ROOT_PATH) {
          return fail(
            "the root folder cannot be deleted. Deleting the whole filesystem is the delete_filesystem action on /app/filesystems.",
            "invalid_arguments"
          );
        }
        if (!tree) {
          return fail(
            "the filesystem has not loaded yet; read the page state again in a moment.",
            "not_ready"
          );
        }
        const node = tree.byPath.get(v.path);
        if (!node) {
          return fail(
            `nothing exists at '${given}' in this filesystem; \`nodes\` and read_filesystem_path show what does.`,
            "not_found"
          );
        }
        if (
          deleting ||
          pathDialog ||
          importTarget !== null ||
          (pendingDelete && pendingDelete.path !== node.path)
        ) {
          return fail(
            `the '${openDialog?.kind}' dialog is open on the page; the user finishes or closes it first.`,
            "dialog_open"
          );
        }
        setPendingDelete(node);
        const counts = countDescendants(node);
        const nonEmpty = node.type === "folder" && counts.folders + counts.files > 0;
        const agentPath = externalPath(filesystemId, node.path);
        return waitingForUser(
          nonEmpty
            ? `Click 'Delete everything' in the dialog that is now open to remove the folder ${node.path} with the ${counts.folders} ${counts.folders === 1 ? "subfolder" : "subfolders"} and ${counts.files} ${counts.files === 1 ? "file" : "files"} in it, or Cancel to keep it. This cannot be undone.`
            : `Click Delete in the dialog that is now open to remove the ${node.type} ${node.path}, or Cancel to keep it. This cannot be undone.`,
          "Read the page state again: `open_dialog` is null once the dialog is closed, and the path is no longer in `nodes` if the user deleted it.",
          { path: node.path, agent_path: agentPath, type: node.type }
        );
      }
      return { ok: false, error: `unknown action: ${key}` };
    },
    [
      PathArgs,
      SearchArgs,
      filesystemId,
      navigateTo,
      selectedPath,
      tree,
      deleting,
      pendingDelete,
      pathDialog,
      importTarget,
      openDialog,
    ]
  );

  // --- Render ---------------------------------------------------------------------
  if (filesystemId === "_") {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  if (treeError?.notFound) {
    return (
      <div className="space-y-4">
        <h1 className="font-display text-2xl font-semibold tracking-tight">
          Filesystem not found
        </h1>
        <p className="text-muted-foreground text-sm">
          This filesystem doesn&apos;t exist or you don&apos;t have access to it.
        </p>
        <Button asChild variant="outline">
          <Link href="/app/filesystems">
            <ArrowLeft className="size-4" />
            Back to filesystems
          </Link>
        </Button>
      </div>
    );
  }

  const showTree = !isMobile || mobileView === "tree";
  const showContent = !isMobile || mobileView === "content";

  // New folder/file: prefill the parent with a trailing slash so the user
  // only types the name. Move: prefill the current path.
  const pathDialogInitial = !pathDialog
    ? ROOT_PATH
    : pathDialog.kind === "move"
      ? pathDialog.node.path
      : joinPath(pathDialog.parent.path, "");

  const content = (
    <>
      {treeError && !treeError.notFound && (
        <div className="border-destructive/40 bg-destructive/5 flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
          <span className="text-destructive">{treeError.message}</span>
          <Button variant="outline" size="sm" onClick={() => void refreshTree()}>
            <RotateCw className="size-4" />
            Retry
          </Button>
        </div>
      )}
      {!tree || !selectedNode ? (
        <div className="space-y-3">
          <Skeleton className="h-7 w-56" />
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : selectedNode.type === "folder" ? (
        <FolderView
          key={selectedNode.path}
          node={selectedNode}
          isRoot={selectedNode.path === ROOT_PATH}
          onSelect={navigateTo}
          onSaveDescription={(d) => saveFolderDescription(selectedNode, d)}
          onSaveName={selectedNode.path === ROOT_PATH ? saveFilesystemName : undefined}
          actions={nodeActions}
        />
      ) : (
        <FileView
          key={selectedNode.path}
          filesystemId={filesystemId}
          node={selectedNode}
          actions={nodeActions}
          onDirtyChange={onDirtyChange}
          onSaved={onFileSaved}
          startInEditMode={editOnOpen === selectedNode.path}
          externalRevision={toolRevision}
          onContentChange={onFileContentChange}
        />
      )}
    </>
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {/* Header */}
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Button
          variant="ghost"
          size="icon"
          className="shrink-0"
          aria-label="Back to filesystems"
          onClick={() => {
            if (!confirmDiscard()) return;
            router.push("/app/filesystems");
          }}
        >
          <ArrowLeft className="size-4" />
        </Button>
        <FolderTree className="text-primary size-5 shrink-0" />
        <h1 className="font-display min-w-0 truncate text-xl font-semibold tracking-tight">
          {treeData?.name ?? <Skeleton className="inline-block h-6 w-40 align-middle" />}
        </h1>
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setImportTarget(importHerePath)}
            disabled={!selectedNode}
            aria-label="Import folder"
          >
            <FolderInput className="size-4" />
            <span className="hidden sm:inline">Import folder</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void exportZip()}
            disabled={treeLoading || exporting || !treeData}
            aria-label="Export filesystem"
          >
            <Download className={exporting ? "size-4 animate-pulse" : "size-4"} />
            <span className="hidden sm:inline">Export</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void refreshTree()}
            disabled={treeLoading}
            aria-label="Refresh tree"
          >
            <RotateCw className={treeLoading ? "size-4 animate-spin" : "size-4"} />
            <span className="hidden sm:inline">Refresh</span>
          </Button>
        </div>
      </div>

      <PathBreadcrumb
        filesystemId={filesystemId}
        path={selectedPath}
        onNavigate={navigateTo}
        className="bg-muted/40 shrink-0 rounded-md px-2 py-1.5"
      />

      {/* Panes */}
      <div className="border-border bg-card flex min-h-0 flex-1 overflow-hidden rounded-lg border">
        {showTree && (
          <div
            className={
              isMobile
                ? "flex min-h-0 w-full flex-col"
                : "border-border flex min-h-0 w-72 shrink-0 flex-col border-r"
            }
          >
            <ExplorerTree
              filesystemId={filesystemId}
              root={tree?.root ?? null}
              loading={treeLoading}
              selectedPath={selectedPath}
              expanded={expanded}
              onSelect={navigateTo}
              onToggleExpand={toggleExpand}
              actions={nodeActions}
              query={query}
              onQueryChange={setQuery}
            />
          </div>
        )}
        {showContent && (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {isMobile && (
              <div className="border-border flex shrink-0 items-center border-b px-2 py-1.5">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    if (!confirmDiscard()) return;
                    setMobileView("tree");
                  }}
                >
                  <ChevronLeft className="size-4" />
                  Files
                </Button>
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-5">{content}</div>
          </div>
        )}
      </div>

      {pathDialog && (
        <PathDialog
          open
          onOpenChange={(o) => {
            if (!o) setPathDialog(null);
          }}
          kind={pathDialog.kind}
          filesystemId={filesystemId}
          initialPath={pathDialogInitial}
          sourcePath={pathDialog.kind === "move" ? pathDialog.node.path : undefined}
          sourceType={pathDialog.kind === "move" ? pathDialog.node.type : undefined}
          existingPaths={existingPaths}
          onSubmit={submitPathDialog}
        />
      )}

      {importTarget !== null && (
        <FilesystemImportDialog
          open
          onOpenChange={(o) => {
            if (!o) setImportTarget(null);
          }}
          mode={{ kind: "into", filesystemId, targetPath: importTarget }}
          onFinished={(info) => void onImportFinished(info)}
        />
      )}

      <ConfirmDialog
        open={!!pendingDelete}
        onOpenChange={(o) => {
          if (!o) setPendingDelete(null);
        }}
        title={
          pendingDelete?.type === "folder" ? "Delete this folder?" : "Delete this file?"
        }
        description={
          pendingDelete ? (
            <DeleteDescription node={pendingDelete} />
          ) : undefined
        }
        confirmLabel={
          pendingDelete?.type === "folder" &&
          countDescendants(pendingDelete).files + countDescendants(pendingDelete).folders > 0
            ? "Delete everything"
            : "Delete"
        }
        loadingLabel="Deleting"
        loading={deleting}
        onConfirm={confirmDelete}
      />
    </div>
  );
}

function DeleteDescription({ node }: { node: TreeNode }) {
  if (node.type === "file") {
    return (
      <>
        <code className="text-foreground font-mono text-xs">{node.path}</code> will be
        permanently removed. This cannot be undone.
      </>
    );
  }
  const counts = countDescendants(node);
  const total = counts.folders + counts.files;
  if (total === 0) {
    return (
      <>
        The empty folder{" "}
        <code className="text-foreground font-mono text-xs">{node.path}</code> will be
        removed.
      </>
    );
  }
  return (
    <>
      <code className="text-foreground font-mono text-xs">{node.path}</code> is not
      empty. Deleting it will <span className="text-foreground font-medium">recursively</span>{" "}
      remove {counts.folders} {counts.folders === 1 ? "subfolder" : "subfolders"} and{" "}
      {counts.files} {counts.files === 1 ? "file" : "files"}. This cannot be undone.
    </>
  );
}
