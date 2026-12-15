import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import type { ApiFilesystemTreeNode, GetFilesystemTreeResponse } from "@/types/api";

const FS = "11111111-2222-4333-8444-555555555555";

// --- next/navigation: a URL the page can read and change ---------------------
const nav = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = { search: "" };
  const go = (href: string) => {
    state.search = href.split("?")[1] ?? "";
    for (const listener of listeners) listener();
  };
  return {
    state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    router: { push: vi.fn(go), replace: vi.fn(go), back: vi.fn(), prefetch: vi.fn() },
  };
});
vi.mock("next/navigation", async () => {
  const React = await import("react");
  return {
    useRouter: () => nav.router,
    useParams: () => ({ filesystem_id: "11111111-2222-4333-8444-555555555555" }),
    usePathname: () => "/app/filesystems/11111111-2222-4333-8444-555555555555",
    useSearchParams: () => {
      const search = React.useSyncExternalStore(nav.subscribe, () => nav.state.search);
      return React.useMemo(() => new URLSearchParams(search), [search]);
    },
  };
});

// --- Aj page hooks: hand the test what the page registers --------------------
type PageData = {
  data: Record<string, unknown>;
  actions: Record<string, { description: string; argsSchema: unknown }>;
};
type ActionHandler = (key: string, args: Record<string, unknown>) => Promise<unknown>;
const page: { getData: (() => PageData) | null; doAction: ActionHandler | null } = {
  getData: null,
  doAction: null,
};
vi.mock("@ajentify/chat", async (importOriginal) => ({
  // The filesystem tools (used below as Aj would) need the real edit helpers.
  ...(await importOriginal<typeof import("@ajentify/chat")>()),
  useGetPageData: (getter: () => PageData) => {
    page.getData = getter;
  },
  useDoPageAction: (handler: ActionHandler) => {
    page.doAction = handler;
  },
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), loading: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

vi.mock("@/lib/hooks/use-media-query", () => ({ useIsMobile: () => false }));

// CodeMirror is heavy; a textarea is enough to type an unsaved edit.
vi.mock("@/components/primitives/code-editor", () => ({
  CodeEditor: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea aria-label="File content" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));
vi.mock("@/components/blocks/markdown-view", () => ({
  MarkdownView: ({ children }: { children: string }) => <div data-testid="markdown">{children}</div>,
}));

// --- API ---------------------------------------------------------------------
const listFilesystems = vi.fn();
const getTree = vi.fn();
const getNode = vi.fn();
const createFile = vi.fn();
const updateFile = vi.fn();
const movePath = vi.fn();
const deleteNode = vi.fn();
vi.mock("@/lib/api/filesystems", () => ({
  filesystemsApi: {
    list: (...a: unknown[]) => listFilesystems(...a),
    tree: (...a: unknown[]) => getTree(...a),
    node: (...a: unknown[]) => getNode(...a),
    createFile: (...a: unknown[]) => createFile(...a),
    updateFile: (...a: unknown[]) => updateFile(...a),
    move: (...a: unknown[]) => movePath(...a),
    deleteNode: (...a: unknown[]) => deleteNode(...a),
  },
}));

import FilesystemExplorerPage from "../page";
import { cutText } from "@/components/chat/aj-chat-shell";
import { createFilesystemToolHandlers } from "@/lib/aj/filesystem-tools";
import { ApiError } from "@/lib/api/errors";
import {
  useFilesystemRevisionsStore,
  useFilesystemsStore,
} from "@/lib/stores/filesystems-store";
import { useOrgStore } from "@/lib/stores/org-store";

const tools = createFilesystemToolHandlers({ navigateTo: nav.router.push });
const ctx = <T extends string>(toolName: T) => ({ toolCallId: "call_1", toolName });

function folder(path: string, description = ""): ApiFilesystemTreeNode {
  const name = path.split("/").pop()!;
  return {
    path,
    type: "folder",
    name,
    parent_path: path.slice(0, path.lastIndexOf("/")) || "/",
    description,
    size_bytes: 0,
    updated_at: 10,
  };
}
function file(path: string, size_bytes = 12, updated_at = 20): ApiFilesystemTreeNode {
  const name = path.split("/").pop()!;
  return {
    path,
    type: "file",
    name,
    parent_path: path.slice(0, path.lastIndexOf("/")) || "/",
    size_bytes,
    updated_at,
  };
}
function tree(nodes: ApiFilesystemTreeNode[]): GetFilesystemTreeResponse {
  return {
    filesystem_id: FS,
    name: "Support memory",
    description: "What the support agent knows.",
    nodes,
  };
}

const NODES = [
  folder("/notes", "Running notes."),
  folder("/notes/archive", "Old notes."),
  file("/notes/archive/2025.txt"),
  file("/notes/todo.txt"),
];

/** What `GET /node` answers for a file. */
function stored(path: string, content: string, updated_at = 20) {
  return {
    type: "file",
    path,
    name: path.split("/").pop(),
    parent_path: path.slice(0, path.lastIndexOf("/")) || "/",
    content,
    size_bytes: content.length,
    created_at: 1,
    updated_at,
  };
}

async function renderExplorer(selected?: string) {
  nav.state.search = selected ? `path=${encodeURIComponent(selected)}` : "";
  render(<FilesystemExplorerPage />);
  await waitFor(() => expect(state().node_count).toBeGreaterThan(0));
}

const state = () => page.getData!().data;
const editor = () => screen.getByLabelText("File content") as HTMLTextAreaElement;

beforeEach(() => {
  page.getData = null;
  page.doAction = null;
  for (const mock of [
    listFilesystems,
    getTree,
    getNode,
    createFile,
    updateFile,
    movePath,
    deleteNode,
    toast.success,
    toast.error,
  ]) {
    mock.mockReset();
  }
  nav.router.push.mockClear();
  nav.router.replace.mockClear();
  useFilesystemsStore.getState().reset();
  useFilesystemRevisionsStore.setState({ revisions: {} });
  useOrgStore.setState({ activeOrgId: "o1" });
  listFilesystems.mockResolvedValue({
    filesystems: [
      {
        filesystem_id: FS,
        org_id: "o1",
        name: "Support memory",
        description: "What the support agent knows.",
        created_at: 1,
        updated_at: 2,
      },
    ],
  });
  getTree.mockResolvedValue(tree(NODES));
  getNode.mockResolvedValue(stored("/notes/todo.txt", "- buy milk\n"));
});

describe("/app/filesystems/{id}: what Aj is told", () => {
  it("gives every path in the page's form and in the agent-facing form", async () => {
    await renderExplorer("/notes");

    expect(state()).toMatchObject({
      page: "filesystem_explorer",
      filesystem_id: FS,
      name: "Support memory",
      agent_root_path: `/${FS}`,
      selected_path: "/notes",
      selected_agent_path: `/${FS}/notes`,
      selected_type: "folder",
      selected_file_content: null,
      file_has_unsaved_changes: false,
      node_count: 4,
      open_dialog: null,
    });
    expect(state().nodes).toEqual([
      { path: "/notes", agent_path: `/${FS}/notes`, type: "folder", description: "Running notes.", size_bytes: 0 },
      {
        path: "/notes/archive",
        agent_path: `/${FS}/notes/archive`,
        type: "folder",
        description: "Old notes.",
        size_bytes: 0,
      },
      { path: "/notes/archive/2025.txt", agent_path: `/${FS}/notes/archive/2025.txt`, type: "file", size_bytes: 12 },
      { path: "/notes/todo.txt", agent_path: `/${FS}/notes/todo.txt`, type: "file", size_bytes: 12 },
    ]);
  });

  it("says that Aj edits with the organization-wide tools, and which actions only ask", async () => {
    await renderExplorer();

    const { data, actions } = page.getData!();
    const note = String(data.note);
    for (const tool of [
      "create_filesystem_folder",
      "write_filesystem_file",
      "edit_filesystem_file",
      "move_filesystem_path",
      "read_filesystem_path",
    ]) {
      expect(note).toContain(tool);
    }
    expect(note).toContain("take effect immediately");
    expect(note).not.toContain("are user actions");
    expect(Object.keys(actions).sort()).toEqual(["delete_path", "navigate_to_path", "set_search"]);
    expect(actions.delete_path.description).toContain("Nothing is deleted until the user confirms");
  });

  it("gives the selected file's text once it has loaded", async () => {
    await renderExplorer("/notes/todo.txt");

    await waitFor(() => expect(state().selected_file_content).toBe("- buy milk\n"));
    expect(getNode).toHaveBeenCalledWith(FS, "/notes/todo.txt");
    expect(state()).toMatchObject({
      selected_type: "file",
      selected_agent_path: `/${FS}/notes/todo.txt`,
      file_has_unsaved_changes: false,
    });
  });

  it("cuts a long file the way the shell's cutText marks a cut", async () => {
    const long = Array.from({ length: 900 }, (_, i) => `line ${i}`).join("\n");
    getNode.mockResolvedValue(stored("/notes/todo.txt", long));

    await renderExplorer("/notes/todo.txt");

    await waitFor(() => expect(state().selected_file_content).not.toBeNull());
    expect(long.length).toBeGreaterThan(4000);
    expect(state().selected_file_content).toBe(cutText(long, 4000).text);
  });

  it("includes the user's unsaved edits in the text and flags them", async () => {
    await renderExplorer("/notes/todo.txt");
    await waitFor(() => expect(editor().value).toBe("- buy milk\n"));

    fireEvent.change(editor(), { target: { value: "- buy milk\n- call Sam\n" } });

    await waitFor(() => expect(state().file_has_unsaved_changes).toBe(true));
    expect(state().selected_file_content).toBe("- buy milk\n- call Sam\n");
  });

  it("keeps the state small for a large filesystem", async () => {
    const many: ApiFilesystemTreeNode[] = [];
    for (let c = 0; c < 40; c++) {
      const customer = `/customers/customer-${String(c).padStart(3, "0")}`;
      many.push(folder(customer, "Everything known about this customer: profile, calls and open issues."));
      for (const name of ["profile.md", "calls.md", "open-issues.md", "preferences.md"]) {
        many.push(file(`${customer}/${name}`, 2048));
      }
    }
    getTree.mockResolvedValue(tree([folder("/customers", "One folder per customer."), ...many]));
    const long = "x".repeat(50_000);
    getNode.mockResolvedValue(stored("/customers/customer-000/profile.md", long));

    await renderExplorer("/customers/customer-000/profile.md");
    await waitFor(() => expect(state().selected_file_content).not.toBeNull());

    expect(state().node_count).toBe(201);
    expect(state().nodes).toHaveLength(100);
    const bytes = JSON.stringify(page.getData!().data).length;
    // Measured at 23,788: 100 nodes with both paths (17,985), 4,000
    // characters of the file, and the note.
    expect(bytes).toBeLessThan(26_000);
  });
});

describe("/app/filesystems/{id}: page actions", () => {
  it("selects a node given by its agent-facing path", async () => {
    await renderExplorer();

    const result = await act(() => page.doAction!("navigate_to_path", { path: `/${FS}/notes/archive` }));

    expect(result).toEqual({ ok: true, path: "/notes/archive", agent_path: `/${FS}/notes/archive` });
    await waitFor(() => expect(state().selected_path).toBe("/notes/archive"));
  });

  it("still selects a node given by the page's own path, and refuses one that is not there", async () => {
    await renderExplorer();

    expect(await act(() => page.doAction!("navigate_to_path", { path: "/notes" }))).toMatchObject({
      ok: true,
      path: "/notes",
    });
    expect(await page.doAction!("navigate_to_path", { path: "/nope" })).toEqual({
      ok: false,
      error: "no such path",
    });
  });

  it("does not leave a file with unsaved edits, and raises no browser prompt", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    await renderExplorer("/notes/todo.txt");
    await waitFor(() => expect(editor().value).toBe("- buy milk\n"));
    fireEvent.change(editor(), { target: { value: "- mine\n" } });
    await waitFor(() => expect(state().file_has_unsaved_changes).toBe(true));

    const result = await page.doAction!("navigate_to_path", { path: "/notes" });

    expect(result).toMatchObject({ ok: false, code: "unsaved_changes" });
    expect(confirm).not.toHaveBeenCalled();
    expect(nav.router.push).not.toHaveBeenCalled();
    expect(state().selected_path).toBe("/notes/todo.txt");
    expect(editor().value).toBe("- mine\n");
    // Selecting the path that is already selected changes nothing and is fine.
    expect(await page.doAction!("navigate_to_path", { path: "/notes/todo.txt" })).toMatchObject({
      ok: true,
    });
    confirm.mockRestore();
  });

  it.each([`/${FS}/notes/todo.txt`, "/notes/todo.txt"])(
    "delete_path %s opens the confirmation and deletes nothing until the user confirms",
    async (path) => {
      deleteNode.mockResolvedValue({ path: "/notes/todo.txt", type: "file", deleted: { folders: 0, files: 1 } });
      await renderExplorer();

      const result = await act(() => page.doAction!("delete_path", { path }));

      expect(result).toMatchObject({
        ok: true,
        status: "waiting_for_user",
        path: "/notes/todo.txt",
        agent_path: `/${FS}/notes/todo.txt`,
        type: "file",
      });
      expect((result as { user_action: string }).user_action).toContain("Click Delete");
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByText("Delete this file?")).toBeInTheDocument();
      expect(deleteNode).not.toHaveBeenCalled();
      expect(state().open_dialog).toMatchObject({
        kind: "confirm_delete",
        path: "/notes/todo.txt",
        agent_path: `/${FS}/notes/todo.txt`,
        type: "file",
      });

      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

      await waitFor(() => expect(deleteNode).toHaveBeenCalledWith(FS, "/notes/todo.txt", false));
      await waitFor(() => expect(state().open_dialog).toBeNull());
    }
  );

  it("names what a folder contains, and deletes nothing when the user cancels", async () => {
    await renderExplorer();

    const result = await act(() => page.doAction!("delete_path", { path: "/notes" }));

    expect((result as { user_action: string }).user_action).toContain(
      "'Delete everything' in the dialog that is now open to remove the folder /notes with the 1 subfolder and 2 files in it"
    );
    expect(state().open_dialog).toMatchObject({
      kind: "confirm_delete",
      type: "folder",
      contains: { folders: 1, files: 2 },
    });
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Delete everything" })).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(state().open_dialog).toBeNull());
    expect(deleteNode).not.toHaveBeenCalled();
  });

  it.each([
    [{}, "invalid_arguments"],
    [{ path: null }, "invalid_arguments"],
    [{ path: "/" }, "invalid_arguments"],
    [{ path: `/${FS}` }, "invalid_arguments"],
    [{ path: "/notes/../x" }, "invalid_arguments"],
    [{ path: "/nope.txt" }, "not_found"],
  ])("delete_path opens nothing for %j", async (args, code) => {
    await renderExplorer();

    const result = await page.doAction!("delete_path", args as Record<string, unknown>);

    expect(result).toMatchObject({ ok: false, code });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(state().open_dialog).toBeNull();
    expect(deleteNode).not.toHaveBeenCalled();
  });

  it("keeps the confirmation the user is looking at when asked to delete something else", async () => {
    await renderExplorer();
    await act(() => page.doAction!("delete_path", { path: "/notes/todo.txt" }));
    await screen.findByRole("dialog");

    const other = await page.doAction!("delete_path", { path: "/notes/archive" });
    expect(other).toMatchObject({ ok: false, code: "dialog_open" });
    expect(state().open_dialog).toMatchObject({ kind: "confirm_delete", path: "/notes/todo.txt" });

    // Asking again for the same path is the same request.
    const again = await page.doAction!("delete_path", { path: "/notes/todo.txt" });
    expect(again).toMatchObject({ ok: true, status: "waiting_for_user" });
    expect(deleteNode).not.toHaveBeenCalled();
  });

  it("shows Aj a dialog the user opened, and refuses to stack a confirmation on it", async () => {
    await renderExplorer("/notes");

    fireEvent.click(screen.getByRole("button", { name: "New file" }));
    await screen.findByRole("dialog");

    expect(state().open_dialog).toMatchObject({
      kind: "new_file",
      parent_path: "/notes",
      parent_agent_path: `/${FS}/notes`,
    });
    const result = await page.doAction!("delete_path", { path: "/notes/todo.txt" });
    expect(result).toMatchObject({ ok: false, code: "dialog_open" });
    expect(screen.queryByText("Delete this file?")).not.toBeInTheDocument();
  });
});

describe("/app/filesystems/{id}: a filesystem tool changes it while the page is open", () => {
  it("reloads the tree", async () => {
    await renderExplorer("/notes");
    expect(getTree).toHaveBeenCalledTimes(1);
    createFile.mockResolvedValue({ type: "file", path: "/notes/ideas.txt", size_bytes: 5, updated_at: 30 });
    getTree.mockResolvedValue(tree([...NODES, file("/notes/ideas.txt", 5, 30)]));

    const result = await act(() =>
      Promise.resolve(
        tools.write_filesystem_file(
          { path: `/${FS}/notes/ideas.txt`, content: "ideas" },
          ctx("write_filesystem_file")
        )
      )
    );

    expect(result).toMatchObject({ ok: true, created: true });
    await waitFor(() => expect(state().node_count).toBe(5));
    expect(getTree).toHaveBeenCalledTimes(2);
    // In the folder view too, and without sending the user anywhere.
    expect(await screen.findAllByText("ideas.txt")).not.toHaveLength(0);
    expect(state().selected_path).toBe("/notes");
    expect(nav.router.push).not.toHaveBeenCalled();
  });

  it("reloads an open file that has no unsaved edits", async () => {
    await renderExplorer("/notes/todo.txt");
    await waitFor(() => expect(editor().value).toBe("- buy milk\n"));
    updateFile.mockResolvedValue({ type: "file", path: "/notes/todo.txt", size_bytes: 14, updated_at: 21 });

    await act(async () => {
      // The edit tool reads the file, then the page reads what was saved.
      getNode.mockResolvedValueOnce(stored("/notes/todo.txt", "- buy milk\n"));
      getNode.mockResolvedValue(stored("/notes/todo.txt", "- buy oat milk\n", 21));
      const result = await tools.edit_filesystem_file(
        {
          path: `/${FS}/notes/todo.txt`,
          edits: [{ operation: "replace", target: "milk", content: "oat milk" }],
        },
        ctx("edit_filesystem_file")
      );
      expect(result).toMatchObject({ ok: true });
    });

    await waitFor(() => expect(editor().value).toBe("- buy oat milk\n"));
    expect(state().selected_file_content).toBe("- buy oat milk\n");
    expect(state().file_has_unsaved_changes).toBe(false);
    expect(getTree).toHaveBeenCalledTimes(2);
  });

  it("leaves a file with unsaved edits alone, and the user's save meets the API's 409", async () => {
    await renderExplorer("/notes/todo.txt");
    await waitFor(() => expect(editor().value).toBe("- buy milk\n"));
    fireEvent.change(editor(), { target: { value: "- buy milk\n- mine\n" } });
    await waitFor(() => expect(state().file_has_unsaved_changes).toBe(true));
    const reads = getNode.mock.calls.length;
    createFile.mockRejectedValue(new ApiError(409, { error: "exists", code: "already_exists" }));
    updateFile.mockResolvedValueOnce({ type: "file", path: "/notes/todo.txt", size_bytes: 6, updated_at: 21 });

    await act(async () => {
      const result = await tools.write_filesystem_file(
        { path: `/${FS}/notes/todo.txt`, content: "theirs" },
        ctx("write_filesystem_file")
      );
      expect(result).toMatchObject({ ok: true, created: false });
    });

    await waitFor(() => expect(getTree).toHaveBeenCalledTimes(2));
    // The editor keeps what the user typed, and the file was not read again.
    expect(editor().value).toBe("- buy milk\n- mine\n");
    expect(getNode.mock.calls.length).toBe(reads);
    expect(state().file_has_unsaved_changes).toBe(true);

    // Saving sends the version the user opened; the API refuses it.
    updateFile.mockRejectedValueOnce(
      new ApiError(409, { error: "The file was modified since you loaded it.", code: "conflict" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(updateFile).toHaveBeenLastCalledWith(FS, {
      path: "/notes/todo.txt",
      content: "- buy milk\n- mine\n",
      expected_updated_at: 20,
    });
    expect(String(toast.error.mock.calls[0][0])).toContain("Someone else saved this file");
    expect(editor().value).toBe("- buy milk\n- mine\n");
  });

  it("reloads the file once the user discards their edits", async () => {
    await renderExplorer("/notes/todo.txt");
    await waitFor(() => expect(editor().value).toBe("- buy milk\n"));
    fireEvent.change(editor(), { target: { value: "- mine\n" } });
    await waitFor(() => expect(state().file_has_unsaved_changes).toBe(true));
    createFile.mockRejectedValue(new ApiError(409, { error: "exists", code: "already_exists" }));
    updateFile.mockResolvedValue({ type: "file", path: "/notes/todo.txt", size_bytes: 6, updated_at: 21 });
    await act(async () => {
      await tools.write_filesystem_file(
        { path: `/${FS}/notes/todo.txt`, content: "theirs" },
        ctx("write_filesystem_file")
      );
    });
    getNode.mockResolvedValue(stored("/notes/todo.txt", "theirs", 21));

    fireEvent.click(screen.getByRole("button", { name: "Discard" }));

    await waitFor(() => expect(editor().value).toBe("theirs"));
    expect(state().file_has_unsaved_changes).toBe(false);
  });

  it("does not reload for a change to another filesystem", async () => {
    await renderExplorer("/notes/todo.txt");
    await waitFor(() => expect(editor().value).toBe("- buy milk\n"));
    const reads = getNode.mock.calls.length;

    act(() => {
      useFilesystemRevisionsStore.setState({ revisions: { "another-filesystem": 3 } });
    });

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(getTree).toHaveBeenCalledTimes(1);
    expect(getNode.mock.calls.length).toBe(reads);
  });

  it("follows a move of the selected file to a path that exists", async () => {
    await renderExplorer("/notes/todo.txt");
    await waitFor(() => expect(editor().value).toBe("- buy milk\n"));
    movePath.mockResolvedValue({
      source_path: "/notes/todo.txt",
      destination_path: "/notes/archive/todo.txt",
      type: "file",
    });
    getTree.mockResolvedValue(
      tree([NODES[0], NODES[1], NODES[2], file("/notes/archive/todo.txt")])
    );
    getNode.mockRejectedValue(new ApiError(404, { error: "No file or folder exists.", code: "not_found" }));

    await act(async () => {
      const result = await tools.move_filesystem_path(
        { source_path: `/${FS}/notes/todo.txt`, destination_path: `/${FS}/notes/archive/todo.txt` },
        ctx("move_filesystem_path")
      );
      expect(result).toMatchObject({ ok: true });
    });

    // The old path is gone: the page falls back to its folder, with no error shown.
    await waitFor(() => expect(state().selected_path).toBe("/notes"));
    expect(screen.queryByText("No file or folder exists.")).not.toBeInTheDocument();
  });
});
