import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { ApiStage } from "@/types/api";

// --- next/navigation -------------------------------------------------------
const router = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useParams: () => ({ stage_id: "s_support" }),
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

// Heavy or unrelated pieces of the page.
vi.mock("@/components/primitives/code-editor", () => ({ CodeEditor: () => null }));
vi.mock("@/components/blocks/clone-stage-dialog", () => ({ CloneStageDialog: () => null }));
vi.mock("@/components/blocks/delete-stage-dialog", () => ({ DeleteStageDialog: () => null }));
vi.mock("@/components/blocks/plan-result-modal", () => ({ PlanResultModal: () => null }));

// --- API (the real stores sit on top of this) --------------------------------
const listStages = vi.fn();
const updateStage = vi.fn();
const planDeploy = vi.fn();
const applyDeploy = vi.fn();
vi.mock("@/lib/api/stages", () => ({
  stagesApi: {
    list: (...a: unknown[]) => listStages(...a),
    update: (...a: unknown[]) => updateStage(...a),
  },
}));
vi.mock("@/lib/api/agents", () => ({ agentsApi: { list: async () => ({ agents: [] }) } }));
vi.mock("@/lib/api/tools", () => ({ toolsApi: { list: async () => ({ tools: [] }) } }));
vi.mock("@/lib/api/structured-response-endpoints", () => ({
  sresApi: { list: async () => ({ sres: [] }) },
}));
vi.mock("@/lib/api/json-documents", () => ({
  jsonDocumentsApi: { list: async () => ({ json_documents: [] }) },
}));
vi.mock("@/lib/api/parameter-definitions", () => ({
  pdApi: { list: async () => ({ parameter_definitions: [] }) },
}));
vi.mock("@/lib/api/models", () => ({
  modelsApi: { list: async () => ({ models: [] }) },
}));
vi.mock("@/lib/api/deploy", () => ({
  deployApi: {
    plan: (...a: unknown[]) => planDeploy(...a),
    deploy: (...a: unknown[]) => applyDeploy(...a),
  },
}));

import StageDetailPage from "../page";
import { useStagesStore } from "@/lib/stores/stages-store";
import { useOrgStore } from "@/lib/stores/org-store";

const SUPPORT: ApiStage = {
  stage_id: "s_support",
  org_id: "o1",
  name: "support-staging",
  description: "Support agents",
  created_at: 1,
  updated_at: 1,
};

async function renderPage() {
  render(<StageDetailPage />);
  await screen.findByRole("textbox", { name: "Stage name" });
}

/** Calls whatever handler the page has registered now, as each of Aj's
 *  separate tool calls does. */
const doPageAction = (key: string, args: Record<string, unknown> = {}) =>
  page.doAction!(key, args);

beforeEach(() => {
  page.getData = null;
  page.doAction = null;
  for (const m of [listStages, updateStage, planDeploy, applyDeploy]) m.mockReset();
  useStagesStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
  listStages.mockResolvedValue({ stages: [SUPPORT] });
});

describe("/app/stages/[id] — Aj's save page action", () => {
  it("saves the name and description, and nothing else", async () => {
    updateStage.mockImplementation(async (_id: string, patch: Partial<ApiStage>) => ({
      ...SUPPORT,
      ...patch,
    }));
    await renderPage();

    await doPageAction("set_description", { value: "Support agents, EU" });
    await waitFor(() => expect(page.getData!().data.is_dirty).toBe(true));
    const result = await doPageAction("save");

    expect(result).toEqual({ ok: true, saved: true });
    expect(updateStage).toHaveBeenCalledWith("s_support", {
      name: "support-staging",
      description: "Support agents, EU",
    });
    expect(planDeploy).not.toHaveBeenCalled();
    expect(applyDeploy).not.toHaveBeenCalled();
    await waitFor(() => expect(page.getData!().data.is_dirty).toBe(false));
  });

  it("does nothing when there is nothing to save", async () => {
    await renderPage();

    expect(await doPageAction("save")).toMatchObject({ ok: true, saved: false });
    expect(updateStage).not.toHaveBeenCalled();
  });

  it("reports a failed save", async () => {
    updateStage.mockRejectedValue(new Error("boom"));
    await renderPage();

    await doPageAction("set_description", { value: "Changed" });
    await waitFor(() => expect(page.getData!().data.is_dirty).toBe(true));
    const result = await doPageAction("save");

    expect(result).toMatchObject({ ok: false });
    expect((result as { error: string }).error).toBeTruthy();
  });

  it("offers save but not deploy, plan or delete", async () => {
    await renderPage();

    const { data, actions } = page.getData!();
    expect(actions.save).toBeDefined();
    for (const key of ["deploy", "plan", "delete", "clone"]) {
      expect(actions).not.toHaveProperty(key);
    }
    expect(String(data.note)).toContain("plan, and deploy are user actions");
  });
});
