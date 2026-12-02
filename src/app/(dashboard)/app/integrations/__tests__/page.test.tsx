import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import type { ApiAgent, ApiIntegration, ApiIntegrationType } from "@/types/api";

// --- next/navigation -------------------------------------------------------
const replace = vi.fn();
const router = { replace, push: vi.fn(), prefetch: vi.fn() };
let search = "";
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(search),
}));

// --- Aj page hooks: keep the latest registration so tests can drive it ------
type PageData = { data: Record<string, unknown>; actions: Record<string, unknown> };
let getPageData: (() => PageData) | null = null;
let doPageAction: ((key: string, args: unknown) => Promise<unknown>) | null = null;
vi.mock("@ajentify/chat", () => ({
  useGetPageData: (fn: () => PageData) => {
    getPageData = fn;
  },
  useDoPageAction: (fn: (key: string, args: unknown) => Promise<unknown>) => {
    doPageAction = fn;
  },
}));

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    success: (...a: unknown[]) => toastSuccess(...a),
    error: (...a: unknown[]) => toastError(...a),
  },
}));

// --- API (the real stores sit on top of this) --------------------------------
const list = vi.fn();
const listTypes = vi.fn();
const authUrl = vi.fn();
const remove = vi.fn();
vi.mock("@/lib/api/integrations", () => ({
  integrationsApi: {
    list: (...a: unknown[]) => list(...a),
    listTypes: (...a: unknown[]) => listTypes(...a),
    authUrl: (...a: unknown[]) => authUrl(...a),
    delete: (...a: unknown[]) => remove(...a),
  },
}));

const listAgents = vi.fn();
vi.mock("@/lib/api/agents", () => ({
  agentsApi: { list: (...a: unknown[]) => listAgents(...a) },
}));
// The agents store loads the tools and models stores first.
vi.mock("@/lib/api/tools", () => ({
  toolsApi: { list: async () => ({ tools: [] }) },
}));
vi.mock("@/lib/api/parameter-definitions", () => ({
  pdApi: { list: async () => ({ parameter_definitions: [] }) },
}));
vi.mock("@/lib/api/models", () => ({
  modelsApi: { list: async () => ({ models: [] }) },
}));

import IntegrationsPage from "../page";
import { useAgentsStore } from "@/lib/stores/agents-store";
import { useToolsStore } from "@/lib/stores/tools-store";
import { usePdStore } from "@/lib/stores/parameter-definitions-store";
import { useModelsStore } from "@/lib/stores/models-store";
import {
  useIntegrationsStore,
  useIntegrationTypesStore,
} from "@/lib/stores/integrations-store";
import { useOrgStore } from "@/lib/stores/org-store";

const TYPES: ApiIntegrationType[] = [
  { type: "gmail", provider: "google", label: "Gmail", resource: "gmail", access_options: ["read", "write"] },
  { type: "google_calendar", provider: "google", label: "Google Calendar", resource: "calendar", access_options: ["read", "write"] },
  { type: "google_sheets", provider: "google", label: "Google Sheets", resource: "sheets", access_options: ["read", "write"] },
  { type: "google_docs", provider: "google", label: "Google Docs", resource: "docs", access_options: ["read", "write"] },
  { type: "google_drive", provider: "google", label: "Google Drive", resource: "drive", access_options: ["read", "write"] },
  { type: "outlook", provider: "microsoft", label: "Outlook", resource: "outlook", access_options: ["read", "write"] },
];

function integration(over: Partial<ApiIntegration> = {}): ApiIntegration {
  return {
    integration_id: "int_gmail_1",
    org_id: "o1",
    type: "gmail",
    provider: "google",
    account: "jane@example.com",
    granted_scopes: ["https://www.googleapis.com/auth/gmail.readonly"],
    access: ["read"],
    status: "active",
    created_at: 1_700_000_000,
    updated_at: 1_700_000_000,
    ...over,
  };
}

const GMAIL = integration();
const OUTLOOK = integration({
  integration_id: "int_outlook_1",
  type: "outlook",
  provider: "microsoft",
  account: "sam@contoso.com",
  access: ["read", "write"],
  status: "needs_reauth",
});

function agent(agent_id: string, agent_name: string, prompt: string): ApiAgent {
  return {
    agent_id,
    agent_name,
    agent_description: "",
    prompt,
    org_id: "o1",
    is_public: false,
    is_default_agent: false,
    tools: [],
    mcp_connections: [],
    initialize_tool_id: null,
    created_at: 1,
    updated_at: 1,
  };
}

// Integrations are only linked to agents through the id written in the prompt.
const AGENTS = [
  agent("a1", "Inbox helper", "Read mail with the Gmail integration int_gmail_1."),
  agent("a2", "Scheduler", "Use int_gmail_1 to find invites."),
  agent("a3", "Greeter", "Say hello."),
];

const assign = vi.fn();
let originalLocation: Location;

function rowOf(text: string): HTMLElement {
  const row = screen.getByText(text).closest("tr");
  if (!row) throw new Error(`no table row containing ${text}`);
  return row;
}

async function renderPage(rows: ApiIntegration[] = [GMAIL, OUTLOOK]) {
  list.mockResolvedValue({ integrations: rows });
  render(<IntegrationsPage />);
  await waitFor(() => expect(useIntegrationsStore.getState().loaded).toBe(true));
  await waitFor(() => expect(useIntegrationTypesStore.getState().loaded).toBe(true));
}

async function openConnectDialog() {
  fireEvent.click(screen.getAllByRole("button", { name: "Connect integration" })[0]);
  return screen.findByRole("dialog");
}

beforeEach(() => {
  for (const m of [replace, toastSuccess, toastError, list, listTypes, authUrl, remove, assign]) {
    m.mockReset();
  }
  listTypes.mockResolvedValue({ types: TYPES });
  listAgents.mockReset();
  listAgents.mockResolvedValue({ agents: AGENTS });
  for (const store of [useAgentsStore, useToolsStore, usePdStore, useModelsStore]) {
    store.getState().reset();
  }
  search = "";
  getPageData = null;
  doPageAction = null;
  useIntegrationsStore.getState().reset();
  useIntegrationTypesStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
  originalLocation = window.location;
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { href: "http://localhost:3000/app/integrations", assign },
  });
});

afterEach(() => {
  Object.defineProperty(window, "location", {
    configurable: true,
    value: originalLocation,
  });
});

describe("/app/integrations page", () => {
  it("lists the active org's integrations with account, access, status and id", async () => {
    await renderPage();
    expect(list).toHaveBeenCalledWith("o1");

    const gmail = rowOf("int_gmail_1");
    expect(within(gmail).getByText("Gmail")).toBeInTheDocument();
    expect(within(gmail).getByText("jane@example.com")).toBeInTheDocument();
    expect(within(gmail).getByText("Read")).toBeInTheDocument();
    expect(within(gmail).queryByText("Write")).not.toBeInTheDocument();
    expect(within(gmail).getByText("Active")).toBeInTheDocument();
    expect(within(gmail).queryByText("Needs reconnect")).not.toBeInTheDocument();
    expect(
      within(gmail).getByRole("button", { name: "Copy integration id" })
    ).toBeInTheDocument();

    const outlook = rowOf("int_outlook_1");
    expect(within(outlook).getByText("Outlook")).toBeInTheDocument();
    expect(within(outlook).getByText("sam@contoso.com")).toBeInTheDocument();
    expect(within(outlook).getByText("Read")).toBeInTheDocument();
    expect(within(outlook).getByText("Write")).toBeInTheDocument();
    expect(within(outlook).getByText("Needs reconnect")).toBeInTheDocument();
    expect(within(outlook).queryByText("Active")).not.toBeInTheDocument();
  });

  it("copies the integration id", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    await renderPage();
    fireEvent.click(
      within(rowOf("int_gmail_1")).getByRole("button", { name: "Copy integration id" })
    );
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("int_gmail_1"));
  });

  it("shows an empty state with a Connect button when there are none", async () => {
    await renderPage([]);
    expect(screen.getByText("No integrations yet")).toBeInTheDocument();
    // Header + empty state.
    expect(screen.getAllByRole("button", { name: "Connect integration" })).toHaveLength(2);
  });

  it("connect: groups types by provider, sends the chosen type and access, then leaves for the provider", async () => {
    await renderPage();
    const dialog = await openConnectDialog();

    const google = within(dialog).getByRole("heading", { name: "Google" }).closest("section")!;
    const microsoft = within(dialog).getByRole("heading", { name: "Microsoft" }).closest("section")!;
    expect(
      within(google).getAllByRole("button").map((b) => b.textContent)
    ).toEqual(["Gmail", "Google Calendar", "Google Sheets", "Google Docs", "Google Drive"]);
    expect(within(microsoft).getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Outlook",
    ]);
    expect(
      within(dialog).getByText(/connect the same product for several accounts/i)
    ).toBeInTheDocument();
    expect(within(dialog).getByText(/only gets the access you choose here/i)).toBeInTheDocument();

    // Nothing chosen yet: no access boxes, cannot continue.
    expect(within(dialog).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Continue" })).toBeDisabled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Google Sheets" }));
    const read = within(dialog).getByRole("checkbox", { name: /^Read/ });
    const write = within(dialog).getByRole("checkbox", { name: /^Write/ });
    expect(read).toBeChecked();
    expect(write).toBeChecked();

    fireEvent.click(write);
    authUrl.mockResolvedValue({ auth_url: "https://accounts.google.com/o/oauth2/v2/auth?state=s" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continue to Google" }));

    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?state=s")
    );
    expect(authUrl).toHaveBeenCalledTimes(1);
    expect(authUrl).toHaveBeenCalledWith({
      type: "google_sheets",
      access: ["read"],
      org_id: "o1",
    });
  });

  it("connect: both access options are sent by default, in read → write order", async () => {
    await renderPage();
    const dialog = await openConnectDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Outlook" }));
    authUrl.mockResolvedValue({ auth_url: "https://login.microsoftonline.com/x" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continue to Microsoft" }));

    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://login.microsoftonline.com/x"));
    expect(authUrl).toHaveBeenCalledWith({
      type: "outlook",
      access: ["read", "write"],
      org_id: "o1",
    });
  });

  it("connect: at least one access option is required", async () => {
    await renderPage();
    const dialog = await openConnectDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Gmail" }));

    fireEvent.click(within(dialog).getByRole("checkbox", { name: /^Read/ }));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /^Write/ }));

    const submit = within(dialog).getByRole("button", { name: "Continue to Google" });
    expect(submit).toBeDisabled();
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Choose at least one.");
    fireEvent.click(submit);
    expect(authUrl).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();

    // Ticking one back makes it valid again.
    fireEvent.click(within(dialog).getByRole("checkbox", { name: /^Write/ }));
    expect(submit).toBeEnabled();
    expect(within(dialog).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("connect: only the type's access_options are offered or sent", async () => {
    listTypes.mockResolvedValue({
      types: [
        { type: "gmail", provider: "google", label: "Gmail", resource: "gmail", access_options: ["read"] },
      ],
    });
    await renderPage();
    const dialog = await openConnectDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Gmail" }));

    expect(within(dialog).getAllByRole("checkbox")).toHaveLength(1);
    expect(within(dialog).getByRole("checkbox", { name: /^Read/ })).toBeChecked();

    authUrl.mockResolvedValue({ auth_url: "https://accounts.google.com/x" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continue to Google" }));
    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(authUrl).toHaveBeenCalledWith({ type: "gmail", access: ["read"], org_id: "o1" });
  });

  it("connect: an API failure is shown and the browser stays put", async () => {
    await renderPage();
    const dialog = await openConnectDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Gmail" }));
    authUrl.mockRejectedValue({ status: 400, body: { error: "Unknown integration type" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continue to Google" }));

    expect(await within(dialog).findByText("Unknown integration type")).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
    // Recoverable: the button is usable again.
    expect(within(dialog).getByRole("button", { name: "Continue to Google" })).toBeEnabled();
  });

  it("connect: a failed types load can be retried", async () => {
    // Fails on page load and again when the dialog retries on open.
    listTypes.mockRejectedValueOnce(new Error("boom")).mockRejectedValueOnce(new Error("boom"));
    list.mockResolvedValue({ integrations: [] });
    render(<IntegrationsPage />);
    await waitFor(() => expect(useIntegrationTypesStore.getState().error).toBe("boom"));

    const dialog = await openConnectDialog();
    expect(
      await within(dialog).findByText("Could not load the available integrations.")
    ).toBeInTheDocument();
    expect(listTypes).toHaveBeenCalledTimes(2);
    expect(within(dialog).getByRole("button", { name: "Continue" })).toBeDisabled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(await within(dialog).findByRole("button", { name: "Gmail" })).toBeInTheDocument();
    expect(listTypes).toHaveBeenCalledTimes(3);
  });

  it("reconnect: re-runs the flow for the row's type with its current access preselected", async () => {
    await renderPage();
    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Gmail · jane@example.com" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Reconnect" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Reconnect Gmail")).toBeInTheDocument();
    expect(within(dialog).getByText("jane@example.com")).toBeInTheDocument();
    // The product is fixed: no picker.
    expect(within(dialog).queryByRole("button", { name: "Outlook" })).not.toBeInTheDocument();
    expect(within(dialog).getByRole("checkbox", { name: /^Read/ })).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: /^Write/ })).not.toBeChecked();

    authUrl.mockResolvedValue({ auth_url: "https://accounts.google.com/again" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Continue to Google" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://accounts.google.com/again"));
    expect(authUrl).toHaveBeenCalledWith({ type: "gmail", access: ["read"], org_id: "o1" });
  });

  it("reconnect: a row that needs it has a one-click Reconnect", async () => {
    await renderPage();
    expect(
      within(rowOf("int_gmail_1")).queryByRole("button", { name: "Reconnect" })
    ).not.toBeInTheDocument();
    fireEvent.click(within(rowOf("int_outlook_1")).getByRole("button", { name: "Reconnect" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Reconnect Outlook")).toBeInTheDocument();
    expect(within(dialog).getByRole("checkbox", { name: /^Read/ })).toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: /^Write/ })).toBeChecked();
  });

  it("reconnect is not offered for a type the API does not list", async () => {
    await renderPage([integration({ integration_id: "int_jira_1", type: "jira", provider: "atlassian", account: null, access: [] })]);
    expect(within(rowOf("int_jira_1")).getByText("Jira")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Actions for Jira" }));
    expect(await screen.findByRole("menuitem", { name: "Delete" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Reconnect" })).not.toBeInTheDocument();
  });

  it("delete: names the agents whose prompt mentions it, calls the API and removes the row", async () => {
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().loaded).toBe(true));
    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Gmail · jane@example.com" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Delete this integration?")).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      "Gmail · jane@example.com (int_gmail_1) will be removed. 2 agents' prompts mention it and will no longer be able to use it: Inbox helper, Scheduler. Their prompts are not changed."
    );
    expect(dialog).toHaveTextContent(/This only removes it from Ajentify/);
    expect(remove).not.toHaveBeenCalled();

    remove.mockResolvedValue(undefined);
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(remove).toHaveBeenCalledWith("int_gmail_1"));
    await waitFor(() => expect(screen.queryByText("int_gmail_1")).not.toBeInTheDocument());
    expect(screen.getByText("int_outlook_1")).toBeInTheDocument();
    expect(toastSuccess).toHaveBeenCalledWith("Deleted Gmail · jane@example.com");
    expect(useIntegrationsStore.getState().data.map((i) => i.integration_id)).toEqual([
      "int_outlook_1",
    ]);
  });

  it("delete: says when no agent's prompt mentions the integration", async () => {
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().loaded).toBe(true));
    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Outlook · sam@contoso.com" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("(int_outlook_1) will be removed. No agent's prompt mentions it.");
  });

  it("delete: stays neutral when the agents list could not be loaded", async () => {
    listAgents.mockRejectedValue(new Error("offline"));
    await renderPage();
    await waitFor(() => expect(listAgents).toHaveBeenCalled());
    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Gmail · jane@example.com" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent(
      "Agents whose prompt uses this integration will no longer be able to use it."
    );
    expect(dialog).not.toHaveTextContent("No agent's prompt mentions it");
  });

  it("delete: cancelling leaves everything alone", async () => {
    await renderPage();
    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Gmail · jane@example.com" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(remove).not.toHaveBeenCalled();
    expect(screen.getByText("int_gmail_1")).toBeInTheDocument();
  });

  it("delete: a failed delete keeps the row and toasts the API's message", async () => {
    await renderPage();
    fireEvent.click(
      screen.getByRole("button", { name: "Actions for Gmail · jane@example.com" })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    remove.mockRejectedValue({ status: 403, body: { error: "Not allowed" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Not allowed"));
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(useIntegrationsStore.getState().data.map((i) => i.integration_id)).toEqual([
      "int_gmail_1",
      "int_outlook_1",
    ]);
    // The dialog stays up so the user can try again.
    await waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "Delete" })).toBeEnabled()
    );
  });

  it("highlights the integration named by ?connected= and can dismiss it", async () => {
    search = "connected=int_gmail_1";
    await renderPage();
    const banner = screen.getByRole("status");
    expect(banner).toHaveTextContent("Gmail · jane@example.com is connected");
    expect(banner).toHaveTextContent("int_gmail_1");
    fireEvent.click(within(banner).getByRole("button", { name: "Dismiss" }));
    expect(replace).toHaveBeenCalledWith("/app/integrations");
  });

  it("exposes the list to Aj with public fields only, and a delete action the user must confirm", async () => {
    await renderPage();
    const snapshot = getPageData!();
    const rows = snapshot.data.integrations as Record<string, unknown>[];
    expect(rows).toHaveLength(2);
    expect(Object.keys(rows[0]).sort()).toEqual([
      "access",
      "account",
      "created_at",
      "granted_scopes",
      "integration_id",
      "label",
      "org_id",
      "provider",
      "status",
      "type",
      "updated_at",
    ]);
    expect(Object.keys(snapshot.actions).sort()).toEqual([
      "delete_integration",
      "open_connect_dialog",
      "set_search",
    ]);

    expect(await doPageAction!("delete_integration", { integration_id: "nope" })).toMatchObject({
      ok: false,
    });
    expect(
      await doPageAction!("delete_integration", { integration_id: "int_outlook_1" })
    ).toEqual({ ok: true, awaiting_user_confirmation: true });
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Outlook · sam@contoso.com");
    // Nothing is deleted until the user confirms.
    expect(remove).not.toHaveBeenCalled();
  });
});
