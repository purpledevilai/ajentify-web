import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import type { ApiFilesystem } from "@/types/api";

// --- next/navigation ---------------------------------------------------------
const router = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/app/filesystems",
  useSearchParams: () => new URLSearchParams(),
}));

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

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// --- API (the real store sits on top of this) --------------------------------
const listFilesystems = vi.fn();
const createFilesystem = vi.fn();
const deleteFilesystem = vi.fn();
vi.mock("@/lib/api/filesystems", () => ({
  filesystemsApi: {
    list: (...a: unknown[]) => listFilesystems(...a),
    create: (...a: unknown[]) => createFilesystem(...a),
    delete: (...a: unknown[]) => deleteFilesystem(...a),
  },
}));

import FilesystemsPage from "../page";
import { createFilesystemToolHandlers } from "@/lib/aj/filesystem-tools";
import { useFilesystemsStore } from "@/lib/stores/filesystems-store";
import { useOrgStore } from "@/lib/stores/org-store";

const SUPPORT: ApiFilesystem = {
  filesystem_id: "fs_support",
  org_id: "o1",
  name: "Support memory",
  description: "What the support agent knows.",
  created_at: 100,
  updated_at: 200,
};
const RECIPES: ApiFilesystem = {
  filesystem_id: "fs_recipes",
  org_id: "o1",
  name: "Recipes",
  description: "Family recipes.",
  created_at: 300,
  updated_at: 400,
};

async function renderPage() {
  render(<FilesystemsPage />);
  await waitFor(() => expect(useFilesystemsStore.getState().loaded).toBe(true));
}

const state = () => page.getData!().data;

beforeEach(() => {
  page.getData = null;
  page.doAction = null;
  for (const mock of [listFilesystems, createFilesystem, deleteFilesystem, router.push]) {
    mock.mockReset();
  }
  useFilesystemsStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
  listFilesystems.mockResolvedValue({ filesystems: [SUPPORT] });
  deleteFilesystem.mockResolvedValue({
    filesystem_id: SUPPORT.filesystem_id,
    deleted: { folders: 2, files: 3 },
  });
});

describe("/app/filesystems: what Aj is told", () => {
  it("gives the filesystems as list_filesystems does, with the root path", async () => {
    await renderPage();

    expect(state()).toMatchObject({
      page: "filesystems",
      filesystem_count: 1,
      open_dialog: null,
      filesystems: [
        {
          filesystem_id: "fs_support",
          name: "Support memory",
          description: "What the support agent knows.",
          root_path: "/fs_support",
          created_at: 100,
          updated_at: 200,
        },
      ],
    });
    expect(JSON.stringify(state().filesystems)).not.toContain("org_id");
  });

  it("offers no action that opens the empty 'New filesystem' form", async () => {
    await renderPage();

    const { actions } = page.getData!();
    expect(Object.keys(actions).sort()).toEqual([
      "delete_filesystem",
      "open_import_dialog",
      "set_search",
      "set_sort",
    ]);
    expect(await page.doAction!("open_new_dialog", {})).toEqual({
      ok: false,
      error: "unknown action: open_new_dialog",
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("points Aj at the tools that create and fill a filesystem", async () => {
    await renderPage();

    const note = String(state().note);
    for (const tool of ["create_filesystem", "create_filesystem_folder", "write_filesystem_file"]) {
      expect(note).toContain(tool);
    }
    expect(note).toContain("take effect immediately");
    expect(note).toContain("nothing is deleted until the user clicks Delete");
  });

  it("shows a filesystem Aj created with its tool, without a reload", async () => {
    await renderPage();
    createFilesystem.mockResolvedValue(RECIPES);
    const tools = createFilesystemToolHandlers({ navigateTo: router.push });

    const result = await tools.create_filesystem(
      { name: "Recipes", description: "Family recipes." },
      { toolCallId: "call_1", toolName: "create_filesystem" }
    );

    expect(result).toMatchObject({ ok: true, filesystem: { root_path: "/fs_recipes" } });
    expect(await screen.findByText("Recipes")).toBeInTheDocument();
    expect(state().filesystem_count).toBe(2);
    expect(listFilesystems).toHaveBeenCalledTimes(1);
    // The user stays where they are.
    expect(router.push).not.toHaveBeenCalled();
  });
});

describe("/app/filesystems: delete_filesystem", () => {
  it("opens the confirmation and deletes nothing until the user confirms", async () => {
    await renderPage();

    const result = await page.doAction!("delete_filesystem", { filesystem_id: "fs_support" });

    expect(result).toMatchObject({
      ok: true,
      status: "waiting_for_user",
      filesystem_id: "fs_support",
      name: "Support memory",
    });
    expect((result as { user_action: string }).user_action).toContain("Click Delete");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Delete this filesystem?")).toBeInTheDocument();
    expect(within(dialog).getByText("Support memory")).toBeInTheDocument();
    expect(deleteFilesystem).not.toHaveBeenCalled();
    expect(state().open_dialog).toMatchObject({
      kind: "confirm_delete_filesystem",
      filesystem_id: "fs_support",
      name: "Support memory",
    });
    expect(String((state().open_dialog as { waiting_for: string }).waiting_for)).toContain(
      "The user clicks Delete"
    );

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(deleteFilesystem).toHaveBeenCalledWith("fs_support"));
    await waitFor(() => expect(state().open_dialog).toBeNull());
    expect(state().filesystem_count).toBe(0);
  });

  it("deletes nothing when the user cancels", async () => {
    await renderPage();

    await page.doAction!("delete_filesystem", { filesystem_id: "fs_support" });
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(state().open_dialog).toBeNull());
    expect(deleteFilesystem).not.toHaveBeenCalled();
    expect(state().filesystem_count).toBe(1);
  });

  it.each([
    [{}, "invalid_arguments"],
    [{ filesystem_id: null }, "invalid_arguments"],
    [{ filesystem_id: "fs_other_org" }, "not_found"],
  ])("opens nothing for %j", async (args, code) => {
    await renderPage();

    const result = await page.doAction!("delete_filesystem", args as Record<string, unknown>);

    expect(result).toMatchObject({ ok: false, code });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(state().open_dialog).toBeNull();
    expect(deleteFilesystem).not.toHaveBeenCalled();
  });

  it("keeps the confirmation the user is looking at when asked to delete another one", async () => {
    listFilesystems.mockResolvedValue({ filesystems: [SUPPORT, RECIPES] });
    await renderPage();
    await page.doAction!("delete_filesystem", { filesystem_id: "fs_support" });
    await screen.findByRole("dialog");

    const other = await page.doAction!("delete_filesystem", { filesystem_id: "fs_recipes" });

    expect(other).toMatchObject({ ok: false, code: "dialog_open" });
    expect(state().open_dialog).toMatchObject({ filesystem_id: "fs_support" });
    expect(deleteFilesystem).not.toHaveBeenCalled();
  });

  it("is refused while another dialog is open", async () => {
    await renderPage();
    await page.doAction!("open_import_dialog", {});
    await screen.findByRole("dialog");

    const result = await page.doAction!("delete_filesystem", { filesystem_id: "fs_support" });

    expect(result).toMatchObject({ ok: false, code: "dialog_open" });
    expect((result as { error: string }).error).toContain("import_folder");
    expect(screen.queryByText("Delete this filesystem?")).not.toBeInTheDocument();
  });
});

describe("/app/filesystems: the dialogs that stay the user's", () => {
  it("opens the import dialog and says the folder is the user's to choose", async () => {
    await renderPage();

    const result = await page.doAction!("open_import_dialog", {});

    expect(result).toMatchObject({ ok: true, status: "waiting_for_user" });
    expect((result as { user_action: string }).user_action).toContain("Choose a folder");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Import folder as a new filesystem")).toBeInTheDocument();
    expect(state().open_dialog).toMatchObject({ kind: "import_folder" });
    expect(createFilesystem).not.toHaveBeenCalled();
  });

  it("still opens the 'New filesystem' form from the page's own button, and Aj sees it", async () => {
    await renderPage();

    fireEvent.click(screen.getAllByRole("button", { name: "New filesystem" })[0]);

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("Name")).toBeInTheDocument();
    expect(state().open_dialog).toMatchObject({ kind: "new_filesystem" });

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(state().open_dialog).toBeNull());
  });
});
