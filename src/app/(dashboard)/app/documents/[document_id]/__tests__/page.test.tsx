import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import type { ApiJSONDocument } from "@/types/api";

// --- next/navigation -------------------------------------------------------
const router = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() };
const route = { document_id: "d_profile" };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useParams: () => route,
}));

// --- Aj page hooks: hand the test what the page registers --------------------
type PageData = { data: Record<string, unknown>; actions: Record<string, unknown> };
type ActionHandler = (key: string, args: Record<string, unknown>) => Promise<unknown>;
const page: { getData: (() => PageData) | null; doAction: ActionHandler | null } = {
  getData: null,
  doAction: null,
};
vi.mock("@ajentify/chat", () => ({
  useGetPageData: (getter: () => PageData) => {
    page.getData = getter;
  },
  useDoPageAction: (handler: ActionHandler) => {
    page.doAction = handler;
  },
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// CodeMirror is heavy and irrelevant here.
vi.mock("@/components/primitives/code-editor", () => ({ CodeEditor: () => null }));

// --- API (the real stores sit on top of this) --------------------------------
const listDocs = vi.fn();
const createDoc = vi.fn();
const updateDoc = vi.fn();
vi.mock("@/lib/api/json-documents", () => ({
  jsonDocumentsApi: {
    list: (...a: unknown[]) => listDocs(...a),
    create: (...a: unknown[]) => createDoc(...a),
    update: (...a: unknown[]) => updateDoc(...a),
  },
}));

import DocumentBuilderPage from "../page";
import { useDocumentBuilderStore } from "@/lib/stores/document-builder-store";
import { useJsonDocumentsStore } from "@/lib/stores/json-documents-store";
import { useOrgStore } from "@/lib/stores/org-store";

const PROFILE: ApiJSONDocument = {
  document_id: "d_profile",
  name: "Customer profile",
  data: { tier: "free" },
  org_id: "o1",
  created_at: 1,
  updated_at: 1,
  is_public: false,
};

async function renderPage() {
  render(<DocumentBuilderPage />);
  await screen.findByRole("textbox", { name: "Document name" });
}

const doPageAction = (key: string, args: Record<string, unknown> = {}) =>
  page.doAction!(key, args);

beforeEach(() => {
  page.getData = null;
  page.doAction = null;
  route.document_id = "d_profile";
  for (const m of [router.replace, listDocs, createDoc, updateDoc]) m.mockReset();
  useJsonDocumentsStore.getState().reset();
  useDocumentBuilderStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
  listDocs.mockResolvedValue({ json_documents: [PROFILE] });
});

describe("/app/documents/[id] — Aj's save page action", () => {
  it("saves the draft when Aj edits and saves in one turn", async () => {
    updateDoc.mockImplementation(async (_id: string, patch: Partial<ApiJSONDocument>) => ({
      ...PROFILE,
      ...patch,
    }));
    await renderPage();

    const handler = page.doAction!;
    await handler("set_data", { value: '{"tier": "pro"}' });
    const result = await handler("save", {});

    expect(result).toEqual({ ok: true, saved: true, document_id: "d_profile" });
    expect(updateDoc).toHaveBeenCalledWith("d_profile", { data: { tier: "pro" } });
    expect(useDocumentBuilderStore.getState().isDirty()).toBe(false);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("refuses to save data that is not valid JSON", async () => {
    await renderPage();

    await doPageAction("set_data", { value: '{"tier": ' });
    const result = await doPageAction("save");

    expect(result).toMatchObject({ ok: false });
    expect((result as { error: string }).error).toContain("not valid JSON");
    expect(updateDoc).not.toHaveBeenCalled();
  });

  it("does nothing when there is nothing to save", async () => {
    await renderPage();

    expect(await doPageAction("save")).toMatchObject({ ok: true, saved: false });
    expect(updateDoc).not.toHaveBeenCalled();
  });

  it("creates a new document, returns its id and moves to its page", async () => {
    route.document_id = "_";
    createDoc.mockResolvedValue({ ...PROFILE, document_id: "d_new", name: "Orders" });
    await renderPage();

    await doPageAction("set_name", { value: "Orders" });
    await doPageAction("set_data", { value: '{"open": 3}' });
    const result = await doPageAction("save");

    expect(result).toEqual({ ok: true, saved: true, document_id: "d_new" });
    expect(createDoc).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Orders", data: { open: 3 } }),
    );
    expect(router.replace).toHaveBeenCalledWith("/app/documents/d_new");
  });

  it("reports a failed save and keeps the draft", async () => {
    updateDoc.mockRejectedValue(new Error("boom"));
    await renderPage();

    await doPageAction("set_name", { value: "Renamed" });
    const result = await doPageAction("save");

    expect(result).toMatchObject({ ok: false });
    expect(useDocumentBuilderStore.getState().form?.name).toBe("Renamed");
    expect(useDocumentBuilderStore.getState().isDirty()).toBe(true);
  });
});
