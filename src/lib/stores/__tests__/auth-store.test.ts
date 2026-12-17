import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ApiUser } from "@/types/api";

const getUser = vi.fn();
vi.mock("@/lib/api/user", () => ({
  userApi: { get: (...a: unknown[]) => getUser(...a) },
}));
const setCookie = vi.fn();
const clearCookie = vi.fn();
vi.mock("@/lib/auth/cookie", () => ({
  setIsAuthenticatedCookie: () => setCookie(),
  clearIsAuthenticatedCookie: () => clearCookie(),
}));

import { useAuthStore } from "../auth-store";

const USER: ApiUser = {
  id: "u1",
  email: "ada@example.com",
  first_name: "Ada",
  last_name: "Lovelace",
  organizations: [{ id: "o1", name: "Acme" }],
};

const REFRESH_URL = `${process.env.NEXT_PUBLIC_API_BASE_URL}/refresh`;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

beforeEach(() => {
  getUser.mockReset();
  setCookie.mockReset();
  clearCookie.mockReset();
  fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchMock);
  useAuthStore.setState({
    accessToken: null,
    user: null,
    bootstrapping: false,
    bootstrapped: false,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("authStore.bootstrap", () => {
  it("makes exactly one request, POST /refresh with the cookie, and never reads /user", async () => {
    fetchMock.mockResolvedValue(json({ access_token: "token", user: USER }));

    await expect(useAuthStore.getState().bootstrap()).resolves.toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(REFRESH_URL, {
      method: "POST",
      credentials: "include",
    });
    expect(getUser).not.toHaveBeenCalled();
  });

  it("is bootstrapped with the user from /refresh as soon as it answers", async () => {
    fetchMock.mockResolvedValue(json({ access_token: "token", user: USER }));

    await useAuthStore.getState().bootstrap();

    expect(useAuthStore.getState()).toMatchObject({
      accessToken: "token",
      user: USER,
      bootstrapping: false,
      bootstrapped: true,
    });
    expect(setCookie).toHaveBeenCalledOnce();
    expect(clearCookie).not.toHaveBeenCalled();
  });

  it("sets the user and `bootstrapped` in one update: no state has a user that is still bootstrapping", async () => {
    fetchMock.mockResolvedValue(json({ access_token: "token", user: USER }));
    const seen: Array<{ user: boolean; bootstrapped: boolean }> = [];
    const unsubscribe = useAuthStore.subscribe((s) =>
      seen.push({ user: s.user !== null, bootstrapped: s.bootstrapped })
    );

    await useAuthStore.getState().bootstrap();
    unsubscribe();

    expect(seen.some((s) => s.user && s.bootstrapped)).toBe(true);
    expect(seen.filter((s) => s.user && !s.bootstrapped)).toEqual([]);
  });

  it("does not start a second request while one is under way, or once it is done", async () => {
    let answer: (r: Response) => void = () => {};
    fetchMock.mockReturnValue(new Promise<Response>((r) => (answer = r)));

    const first = useAuthStore.getState().bootstrap();
    await expect(useAuthStore.getState().bootstrap()).resolves.toBe(false);
    answer(json({ access_token: "token", user: USER }));
    await expect(first).resolves.toBe(true);
    await expect(useAuthStore.getState().bootstrap()).resolves.toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  describe("failure", () => {
    async function expectSignedOut() {
      await expect(useAuthStore.getState().bootstrap()).resolves.toBe(false);
      expect(useAuthStore.getState()).toMatchObject({
        accessToken: null,
        user: null,
        bootstrapping: false,
        bootstrapped: true,
      });
      expect(clearCookie).toHaveBeenCalledOnce();
      expect(setCookie).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(getUser).not.toHaveBeenCalled();
    }

    it("signs out when /refresh is not OK", async () => {
      fetchMock.mockResolvedValue(json({ error: "expired" }, 401));
      await expectSignedOut();
    });

    it("signs out when the answer has no access token", async () => {
      fetchMock.mockResolvedValue(json({ user: USER }));
      await expectSignedOut();
    });

    it("signs out when the answer has no user", async () => {
      fetchMock.mockResolvedValue(json({ access_token: "token" }));
      await expectSignedOut();
    });

    it("signs out on a network error", async () => {
      fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
      await expectSignedOut();
    });
  });
});
