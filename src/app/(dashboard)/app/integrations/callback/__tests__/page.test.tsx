import { StrictMode } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { ApiIntegration } from "@/types/api";

const replace = vi.fn();
const router = { replace, push: vi.fn() };
let search = "";
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(search),
}));

const toastSuccess = vi.fn();
vi.mock("sonner", () => ({
  toast: { success: (...a: unknown[]) => toastSuccess(...a), error: vi.fn() },
}));

const authCode = vi.fn();
vi.mock("@/lib/api/integrations", () => ({
  integrationsApi: {
    authCode: (...a: unknown[]) => authCode(...a),
    list: vi.fn(async () => ({ integrations: [] })),
    listTypes: vi.fn(async () => ({ types: [] })),
  },
}));

import IntegrationCallbackPage from "../page";
import {
  useIntegrationsStore,
  useIntegrationTypesStore,
} from "@/lib/stores/integrations-store";
import { useOrgStore } from "@/lib/stores/org-store";

const INTEGRATION: ApiIntegration = {
  integration_id: "int 1/a",
  org_id: "o1",
  type: "google_calendar",
  provider: "google",
  account: "jane@example.com",
  granted_scopes: ["https://www.googleapis.com/auth/calendar.readonly"],
  access: ["read"],
  status: "active",
  created_at: 1,
  updated_at: 1,
};

beforeEach(() => {
  replace.mockReset();
  toastSuccess.mockReset();
  authCode.mockReset();
  search = "";
  useIntegrationsStore.getState().reset();
  useIntegrationTypesStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
});

describe("/app/integrations/callback", () => {
  it("exchanges the code once, stores the integration, toasts and redirects", async () => {
    search = "code=c0de&state=opaque.signed.state&scope=email";
    authCode.mockResolvedValue(INTEGRATION);

    // StrictMode runs the effect twice, as Next does in development.
    render(
      <StrictMode>
        <IntegrationCallbackPage />
      </StrictMode>
    );
    expect(screen.getByText("Finishing the connection…")).toBeInTheDocument();

    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(authCode).toHaveBeenCalledTimes(1);
    // The state goes back untouched; nothing else from the query is sent.
    expect(authCode).toHaveBeenCalledWith({ code: "c0de", state: "opaque.signed.state" });
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith("/app/integrations?connected=int%201%2Fa");
    expect(toastSuccess).toHaveBeenCalledWith("Connected Google Calendar · jane@example.com");
    expect(useIntegrationsStore.getState().data).toEqual([INTEGRATION]);
  });

  it("shows a cancelled state for error=access_denied without calling the API", async () => {
    search = "error=access_denied&state=opaque";
    render(<IntegrationCallbackPage />);

    expect(await screen.findByText("Connection cancelled")).toBeInTheDocument();
    expect(
      screen.getByText("Access wasn't granted, so nothing was connected.")
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to integrations" })).toHaveAttribute(
      "href",
      "/app/integrations"
    );
    expect(authCode).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("shows the provider's description for other errors, even when a code is present", async () => {
    search = "error=server_error&error_description=Try+again+later&code=c&state=s";
    render(<IntegrationCallbackPage />);

    expect(await screen.findByText("Connection failed")).toBeInTheDocument();
    expect(screen.getByText("Try again later")).toBeInTheDocument();
    expect(authCode).not.toHaveBeenCalled();
  });

  it("shows the API's error message and a way back when the exchange fails", async () => {
    search = "code=c0de&state=expired";
    authCode.mockRejectedValue({ status: 400, body: { error: "This link has expired" } });

    render(<IntegrationCallbackPage />);

    expect(await screen.findByText("Connection failed")).toBeInTheDocument();
    expect(screen.getByText("This link has expired")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to integrations" })).toHaveAttribute(
      "href",
      "/app/integrations"
    );
    expect(authCode).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(useIntegrationsStore.getState().data).toEqual([]);
  });

  it.each(["", "code=c0de", "state=s"])(
    "fails without calling the API when the query is %j",
    async (query) => {
      search = query;
      render(<IntegrationCallbackPage />);
      expect(await screen.findByText("Connection failed")).toBeInTheDocument();
      expect(authCode).not.toHaveBeenCalled();
    }
  );
});
