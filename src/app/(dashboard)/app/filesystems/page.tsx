"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  CheckSquare,
  FolderInput,
  FolderTree,
  MoreHorizontal,
  Plus,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { useDoPageAction, useGetPageData } from "@ajentify/chat";
import { Button } from "@/components/primitives/button";
import { PageHeader } from "@/components/blocks/page-header";
import { EmptyState } from "@/components/blocks/empty-state";
import { ConfirmDialog } from "@/components/blocks/confirm-dialog";
import { CopyButton } from "@/components/blocks/copy-button";
import { CreateFilesystemDialog } from "@/components/blocks/create-filesystem-dialog";
import { FilesystemImportDialog } from "@/components/blocks/filesystem-import-dialog";
import {
  DataTable,
  type BulkAction,
  type ColumnDef,
} from "@/components/blocks/data-table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useOrgStore } from "@/lib/stores/org-store";
import {
  useFilesystemsStore,
  filesystemsActions,
} from "@/lib/stores/filesystems-store";
import { FILESYSTEM_EXPLORER_PREFETCH_HREF } from "@/lib/constants/builder-routes";
import { formatDateTime, formatRelativeTime } from "@/lib/utils/date";
import { getErrorMessage } from "@/lib/api/errors";
import { toFilesystemSummary } from "@/lib/aj/summaries";
import { fail, stringArg, waitingForUser } from "@/lib/aj/tool-result";
import type { ApiFilesystem } from "@/types/api";

export default function FilesystemsPage() {
  const router = useRouter();
  const orgId = useOrgStore((s) => s.activeOrgId);
  const data = useFilesystemsStore((s) => s.data);
  const loaded = useFilesystemsStore((s) => s.loaded);
  const loading = useFilesystemsStore((s) => s.loading);
  const error = useFilesystemsStore((s) => s.error);
  const ensureLoaded = useFilesystemsStore((s) => s.ensureLoaded);

  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [bulkMode, setBulkMode] = useState(false);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{
    columnId: string;
    direction: "asc" | "desc";
  } | null>({ columnId: "updated_at", direction: "desc" });
  const [pendingDelete, setPendingDelete] = useState<ApiFilesystem | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (orgId) ensureLoaded();
  }, [orgId, ensureLoaded]);

  useEffect(() => {
    router.prefetch(FILESYSTEM_EXPLORER_PREFETCH_HREF);
  }, [router]);

  const onDeleteConfirmed = useCallback(async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      const res = await filesystemsActions.delete(pendingDelete.filesystem_id);
      toast.success(
        `Deleted "${pendingDelete.name}" (${res.deleted.folders} folders, ${res.deleted.files} files)`
      );
      setPendingDelete(null);
    } catch (err) {
      toast.error(getErrorMessage(err, "Failed to delete filesystem"));
    } finally {
      setDeleting(false);
    }
  }, [pendingDelete]);

  // --- Aj page hooks --------------------------------------------------------
  const SetSearchArgs = useMemo(() => z.object({ query: z.string() }), []);
  const SetSortArgs = useMemo(
    () =>
      z.object({
        columnId: z.enum(["name", "description", "updated_at"]),
        direction: z.enum(["asc", "desc"]),
      }),
    []
  );
  const DeleteFilesystemArgs = useMemo(
    () =>
      z.object({
        filesystem_id: z
          .string()
          .describe("The filesystem_id of the filesystem to delete, from `filesystems`."),
      }),
    []
  );

  // The dialog that is open, for Aj: what it is about and whose move it is.
  // The bulk-delete confirmation lives inside the table and is not seen here.
  const openDialog = useMemo(() => {
    if (pendingDelete) {
      return {
        kind: "confirm_delete_filesystem",
        filesystem_id: pendingDelete.filesystem_id,
        name: pendingDelete.name,
        waiting_for: deleting
          ? "The filesystem is being deleted; the dialog closes when it is done."
          : "The user clicks Delete to remove this filesystem and everything in it, or Cancel to keep it.",
      };
    }
    if (importOpen) {
      return {
        kind: "import_folder",
        waiting_for:
          "The user chooses a folder on their computer, checks the name and description and clicks Import; or closes the dialog.",
      };
    }
    if (createOpen) {
      return {
        kind: "new_filesystem",
        waiting_for:
          "The user types a name and a description and clicks Create; or closes the dialog.",
      };
    }
    return null;
  }, [pendingDelete, deleting, importOpen, createOpen]);

  useGetPageData(
    () => ({
      data: {
        page: "filesystems",
        filesystem_count: data.length,
        search: query,
        sort,
        filesystems: data.slice(0, 50).map(toFilesystemSummary),
        open_dialog: openDialog,
        note:
          "A filesystem is the platform's memory: a tree of described folders and text files that agents navigate with the Filesystem tools. `filesystems` lists at most 50, with the fields list_filesystems returns; `root_path` is the path your filesystem tools start from. You create a filesystem yourself with the create_filesystem tool and fill it with create_filesystem_folder and write_filesystem_file: they take effect immediately, from any page, and this list updates by itself. The 'New filesystem' button and its form are for the user; no action opens them. Importing a folder from the user's computer is theirs to do: open_import_dialog opens the dialog and they choose the folder. delete_filesystem only opens the confirmation dialog; nothing is deleted until the user clicks Delete there. `open_dialog` is the dialog open on the page now, or null.",
      },
      actions: {
        set_search: {
          description: "Filter the visible filesystems by a search query.",
          argsSchema: z.toJSONSchema(SetSearchArgs),
        },
        set_sort: {
          description: "Sort the table by one of the allowed columns.",
          argsSchema: z.toJSONSchema(SetSortArgs),
        },
        open_import_dialog: {
          description:
            "Open the 'Import folder' dialog so the user can choose a folder on their computer to import as a new filesystem. Only opens the dialog: choosing the folder and starting the import are the user's, and nothing is created until they do. To create a filesystem from what you know, use the create_filesystem tool instead.",
          argsSchema: { type: "object", properties: {}, additionalProperties: false },
        },
        delete_filesystem: {
          description:
            "Ask the user to delete a filesystem with every folder and file in it: opens the confirmation dialog on the page naming it. Nothing is deleted until the user clicks Delete there, and you cannot confirm for them; read the page state again to see whether it is gone.",
          argsSchema: z.toJSONSchema(DeleteFilesystemArgs),
        },
      },
    }),
    [data, query, sort, openDialog, SetSearchArgs, SetSortArgs, DeleteFilesystemArgs]
  );

  useDoPageAction(
    async (key, args) => {
      if (key === "set_search") {
        const parsed = SetSearchArgs.parse(args);
        setQuery(parsed.query);
        return { ok: true, query: parsed.query };
      }
      if (key === "set_sort") {
        const parsed = SetSortArgs.parse(args);
        setSort({ columnId: parsed.columnId, direction: parsed.direction });
        return { ok: true, sort: parsed };
      }
      if (key === "open_import_dialog") {
        if (pendingDelete || createOpen) {
          return fail(
            `the '${openDialog?.kind}' dialog is open on the page; the user closes it first.`,
            "dialog_open"
          );
        }
        setImportOpen(true);
        return waitingForUser(
          "Choose a folder on your computer in the 'Import folder' dialog, check the name and description, and click Import.",
          "Read the page state again. While `open_dialog` is 'import_folder' the user has not finished. After the import the page moves to the new filesystem, and list_filesystems shows it."
        );
      }
      if (key === "delete_filesystem") {
        const id = stringArg((args as { filesystem_id?: unknown } | null)?.filesystem_id);
        if (!id) {
          return fail(
            "delete_filesystem is missing a `filesystem_id` argument; the ids are in this page's `filesystems`.",
            "invalid_arguments"
          );
        }
        const target = data.find((f) => f.filesystem_id === id);
        if (!target) {
          return fail(
            `no filesystem with id '${id}' is in this organization; list_filesystems returns the ids that exist.`,
            "not_found"
          );
        }
        if (
          deleting ||
          importOpen ||
          createOpen ||
          (pendingDelete && pendingDelete.filesystem_id !== target.filesystem_id)
        ) {
          return fail(
            `the '${openDialog?.kind}' dialog is open on the page; the user finishes or closes it first.`,
            "dialog_open"
          );
        }
        setPendingDelete(target);
        return waitingForUser(
          `Click Delete in the dialog that is now open to remove "${target.name}" and every folder and file in it, or Cancel to keep it. This cannot be undone.`,
          "Read the page state again: `open_dialog` is null once the dialog is closed, and the filesystem is no longer in `filesystems` if the user deleted it.",
          { filesystem_id: target.filesystem_id, name: target.name }
        );
      }
      return { ok: false, error: `unknown action: ${key}` };
    },
    [
      SetSearchArgs,
      SetSortArgs,
      data,
      pendingDelete,
      deleting,
      importOpen,
      createOpen,
      openDialog,
    ]
  );

  const columns = useMemo<ColumnDef<ApiFilesystem>[]>(
    () => [
      {
        id: "name",
        header: "Name",
        sortable: true,
        minWidth: "260px",
        sortValue: (f) => f.name.toLowerCase(),
        searchValue: (f) => `${f.name} ${f.filesystem_id}`,
        cell: (f) => (
          <div className="flex min-w-0 items-start gap-3">
            <div className="bg-muted text-primary mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md">
              <FolderTree className="size-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-foreground text-sm font-medium break-words">
                {f.name}
              </div>
              <div className="text-muted-foreground mt-0.5 flex items-center gap-1 font-mono text-xs">
                <span className="truncate" title={`/${f.filesystem_id}`}>
                  /{f.filesystem_id}
                </span>
                <CopyButton value={`/${f.filesystem_id}`} label="Copy agent path" />
              </div>
            </div>
          </div>
        ),
      },
      {
        id: "description",
        header: "Description",
        sortable: true,
        minWidth: "240px",
        sortValue: (f) => f.description.toLowerCase(),
        searchValue: (f) => f.description,
        cell: (f) => (
          <span className="text-muted-foreground line-clamp-2 text-sm">
            {f.description || <span className="italic">No description</span>}
          </span>
        ),
      },
      {
        id: "updated_at",
        header: "Updated",
        sortable: true,
        sortValue: (f) => f.updated_at,
        width: "150px",
        cell: (f) => (
          <span
            className="text-muted-foreground tabular-nums"
            title={formatDateTime(f.updated_at)}
          >
            {formatRelativeTime(f.updated_at)}
          </span>
        ),
      },
      {
        id: "actions",
        header: "",
        width: "56px",
        align: "right",
        cell: (f) => (
          <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button variant="ghost" size="icon" className="size-8" aria-label="Actions" />
                }
              >
                <MoreHorizontal className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuItem
                  onClick={() => router.push(`/app/filesystems/${f.filesystem_id}`)}
                >
                  Open
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => setPendingDelete(f)}
                >
                  <Trash2 className="size-4" />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ),
      },
    ],
    [router]
  );

  const bulkActions = useMemo<BulkAction<ApiFilesystem>[]>(
    () => [
      {
        id: "delete",
        label: "Delete",
        icon: Trash2,
        variant: "destructive",
        confirm: {
          title: (rows) =>
            rows.length === 1
              ? "Delete this filesystem?"
              : `Delete ${rows.length} filesystems?`,
          description: (rows) =>
            rows.length === 1 ? (
              <>
                <span className="text-foreground font-medium">{rows[0].name}</span>{" "}
                and every folder and file in it will be permanently removed.
                Agents whose prompts reference it will get{" "}
                <code className="font-mono text-xs">permission_denied</code>. This
                cannot be undone.
              </>
            ) : (
              `These ${rows.length} filesystems and all their contents will be permanently removed. This cannot be undone.`
            ),
          confirmLabel: "Delete",
        },
        successMessage: (rows) =>
          `Deleted ${rows.length} ${rows.length === 1 ? "filesystem" : "filesystems"}`,
        async run(rows) {
          const results = await Promise.allSettled(
            rows.map((r) => filesystemsActions.delete(r.filesystem_id))
          );
          const failed = results.filter((r) => r.status === "rejected").length;
          if (failed > 0) {
            throw new Error(
              `Deleted ${rows.length - failed} of ${rows.length} filesystems · ${failed} failed`
            );
          }
        },
      },
    ],
    []
  );

  const importButton = (
    <Button variant="outline" onClick={() => setImportOpen(true)}>
      <FolderInput className="size-4" />
      Import folder
    </Button>
  );
  const newButton = (
    <Button variant="gradient" onClick={() => setCreateOpen(true)}>
      <Plus className="size-4" />
      New filesystem
    </Button>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Filesystems"
        subtitle="Folder-and-file memories your agents navigate, read and write."
        actions={
          <>
            <Button
              variant={bulkMode ? "solid" : "outline"}
              onClick={() => setBulkMode((v) => !v)}
              disabled={data.length === 0}
            >
              <CheckSquare className="size-4" />
              {bulkMode ? "Exit bulk select" : "Bulk select"}
            </Button>
            {importButton}
            {newButton}
          </>
        }
      />
      {error && <p className="text-destructive text-sm">{error}</p>}

      <DataTable<ApiFilesystem>
        data={data}
        columns={columns}
        getRowKey={(f) => f.filesystem_id}
        rowHref={(f) => `/app/filesystems/${f.filesystem_id}`}
        loading={loading}
        loaded={loaded}
        defaultSort={{ columnId: "updated_at", direction: "desc" }}
        searchPlaceholder="Search filesystems…"
        query={query}
        onQueryChange={setQuery}
        sort={sort}
        onSortChange={setSort}
        bulkSelectMode={bulkMode}
        onBulkSelectModeChange={setBulkMode}
        bulkActions={bulkActions}
        resourceLabel={{ singular: "filesystem", plural: "filesystems" }}
        emptyState={
          <EmptyState
            icon={FolderTree}
            title="No filesystems yet"
            description="A filesystem memory is a tree of folders (each with a description) and text files. Attach one to an agent and it navigates by folder names, opens only the files it needs, and keeps them up to date — a durable, browsable memory you can read and edit here."
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                {importButton}
                {newButton}
              </div>
            }
          />
        }
      />

      <CreateFilesystemDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreate={(p) => filesystemsActions.create(p)}
        onCreated={(fs) => router.push(`/app/filesystems/${fs.filesystem_id}`)}
      />

      <FilesystemImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        mode={{ kind: "new" }}
        onFinished={({ filesystemId }) =>
          router.push(`/app/filesystems/${filesystemId}`)
        }
      />

      <ConfirmDialog
        open={!!pendingDelete}
        onOpenChange={(o) => {
          if (!o) setPendingDelete(null);
        }}
        title="Delete this filesystem?"
        description={
          pendingDelete ? (
            <>
              <span className="text-foreground font-medium">{pendingDelete.name}</span>{" "}
              and every folder and file in it will be permanently removed. Agents
              whose prompts reference{" "}
              <code className="font-mono text-xs">/{pendingDelete.filesystem_id}</code>{" "}
              will get <code className="font-mono text-xs">permission_denied</code>.
              This cannot be undone.
            </>
          ) : undefined
        }
        confirmLabel="Delete"
        loadingLabel="Deleting"
        loading={deleting}
        onConfirm={onDeleteConfirmed}
      />
    </div>
  );
}
