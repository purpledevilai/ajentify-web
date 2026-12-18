import { ApiError, getErrorMessage } from "@/lib/api/errors";

/**
 * The result shapes of Aj's tools that change something in the user's
 * organization. A handler returns one of these and never throws: a thrown
 * error reaches the model as an opaque failure, while a returned one says
 * what went wrong and what to do next.
 */

/** The change was made. `T` carries what was created or changed. */
export type AjToolOk<T extends object = Record<string, never>> = { ok: true } & T;

/** Nothing changed. `error` is written for the model: what failed and what to do instead. */
export interface AjToolFailure {
  ok: false;
  error: string;
  /** A stable word for the kind of failure, e.g. "invalid_arguments", "not_found". */
  code?: string;
}

/**
 * Aj did everything it could and the rest is the user's: a secret to type, a
 * provider's consent screen, a confirmation. Nothing is finished yet.
 */
export type AjToolWaiting<T extends object = Record<string, never>> = {
  ok: true;
  status: "waiting_for_user";
  /** What the user has to do, in words Aj can pass on. */
  user_action: string;
  /** How Aj finds out that the user did it. */
  then: string;
} & T;

export function ok<T extends object>(result: T): AjToolOk<T> {
  return { ok: true, ...result };
}

export function fail(error: string, code?: string): AjToolFailure {
  return { ok: false, error, ...(code ? { code } : {}) };
}

export function waitingForUser<T extends object>(
  userAction: string,
  then: string,
  extra?: T
): AjToolWaiting<T> {
  return {
    ok: true,
    status: "waiting_for_user",
    user_action: userAction,
    then,
    ...(extra ?? ({} as T)),
  };
}

/** A failed API request as a tool failure: the API's own message, and a code from its status. */
export function apiFailure(err: unknown, what: string): AjToolFailure {
  const message = getErrorMessage(err, err instanceof Error ? err.message : "unknown error");
  const status = err instanceof ApiError ? err.status : null;
  const code =
    status === 404
      ? "not_found"
      : status === 403
        ? "no_access"
        : status === 409
          ? "conflict"
          : status === 400
            ? "rejected"
            : "request_failed";
  return fail(`${what}: ${message}`, code);
}

// --- Arguments -------------------------------------------------------------------
// A model that fills in every argument sends null (or "") for the ones it
// means to leave out, so every reader treats those as absent.

/** A trimmed string argument; "" when it is absent, null or not a string. */
export function stringArg(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** A string argument kept as written (not trimmed); null when absent or not a string. */
export function textArg(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

/** true for `true` / "true"; false for everything else. */
export function boolArg(value: unknown): boolean {
  return value === true || value === "true";
}

/** The strings of an array argument, trimmed, without empties; null when it is not an array. */
export function stringListArg(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
}

/** What a tool module needs from the dashboard shell. */
export interface AjToolDeps {
  /** Client-side route change (the dashboard's `router.push`). */
  navigateTo: (path: string) => void;
}
