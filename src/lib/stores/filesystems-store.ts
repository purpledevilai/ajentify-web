import { create } from "zustand";
import { createListStore } from "./store-factory";
import { filesystemsApi } from "@/lib/api/filesystems";
import { useOrgStore } from "./org-store";
import type {
  ApiFilesystem,
  CreateFilesystemParams,
  UpdateFilesystemParams,
} from "@/types/api";

export const useFilesystemsStore = createListStore<
  ApiFilesystem,
  "filesystem_id"
>({
  name: "filesystems",
  idKey: "filesystem_id",
  fetcher: async () => {
    const orgId = useOrgStore.getState().activeOrgId ?? undefined;
    return (await filesystemsApi.list(orgId)).filesystems;
  },
});

/**
 * How many times each filesystem's folders and files were changed from
 * outside the explorer page (Aj's filesystem tools write from any page). The
 * explorer reloads its tree, and an open file without unsaved edits, when the
 * number for its filesystem moves.
 */
export const useFilesystemRevisionsStore = create<{
  revisions: Record<string, number>;
}>(() => ({ revisions: {} }));

/** The revision of one filesystem's contents; 0 until something changes them. */
export function useFilesystemRevision(filesystem_id: string): number {
  return useFilesystemRevisionsStore((s) => s.revisions[filesystem_id] ?? 0);
}

export const filesystemsActions = {
  async create(body: CreateFilesystemParams) {
    const params: CreateFilesystemParams = {
      ...body,
      org_id: body.org_id ?? useOrgStore.getState().activeOrgId ?? undefined,
    };
    const fs = await filesystemsApi.create(params);
    useFilesystemsStore.getState().upsert(fs);
    return fs;
  },
  async update(filesystem_id: string, body: UpdateFilesystemParams) {
    const fs = await filesystemsApi.update(filesystem_id, body);
    useFilesystemsStore.getState().upsert(fs);
    return fs;
  },
  async delete(filesystem_id: string) {
    const res = await filesystemsApi.delete(filesystem_id);
    useFilesystemsStore.getState().removeById(filesystem_id);
    return res;
  },
  /** Say that this filesystem's folders or files changed outside the explorer. */
  contentsChanged(filesystem_id: string) {
    useFilesystemRevisionsStore.setState((s) => ({
      revisions: {
        ...s.revisions,
        [filesystem_id]: (s.revisions[filesystem_id] ?? 0) + 1,
      },
    }));
  },
};
