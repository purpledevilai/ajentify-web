import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The dashboard's only voice provider is `@ajentify/chat` (its voice mode).
 * The standalone voice package, the two dialogs built on it and the helpers
 * that fed them are gone; this keeps them from coming back.
 */

const ROOT = process.cwd();
const SRC = path.join(ROOT, "src");
// Assembled so that this file does not contain the name it looks for.
const VOICE_PACKAGE = ["@ajentify", "voice"].join("/");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx|js|jsx|mjs|css|json)$/.test(name) ? [full] : [];
  });
}

const files = sourceFiles(SRC);
const read = (file: string) => readFileSync(file, "utf8");
const rel = (file: string) => path.relative(ROOT, file);

describe("the standalone voice package is not used by this app", () => {
  it("scans the source tree", () => {
    expect(files.length).toBeGreaterThan(300);
  });

  it("is not a dependency", () => {
    const pkg = JSON.parse(read(path.join(ROOT, "package.json"))) as Record<
      string,
      Record<string, string> | undefined
    >;
    for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
      expect(Object.keys(pkg[field] ?? {}), field).not.toContain(VOICE_PACKAGE);
    }
    // The chat SDK, which makes the calls now, is.
    expect(Object.keys(pkg.dependencies ?? {})).toContain("@ajentify/chat");
  });

  it("is not imported, or even named, anywhere in src/", () => {
    const naming = files.filter((file) => read(file).includes(VOICE_PACKAGE)).map(rel);
    expect(naming).toEqual([]);
  });

  // The two checks below look for names this file has to spell out.
  const self = path.join("src", "lib", "session", "__tests__", "no-voice-package.test.ts");
  const mentioning = (names: RegExp) =>
    files.filter((file) => rel(file) !== self && names.test(read(file))).map(rel);

  it("has neither of the two voice dialogs", () => {
    for (const file of ["agent-voice-session-dialog.tsx", "context-voice-session-dialog.tsx"]) {
      expect(existsSync(path.join(SRC, "components/blocks", file)), file).toBe(false);
    }
    expect(mentioning(/(Agent|Context)VoiceSessionDialog|voice-session-dialog/)).toEqual([]);
  });

  it("has none of the helpers that only the voice dialogs used", () => {
    expect(
      mentioning(
        /\b(startAgentSession|resumeContextSession|voiceTssUrl|AjentifyVoiceProvider|VoiceCallSession|useRealtimeSession|useRealtimeStore|useRealtimeEvent)\b/
      )
    ).toEqual([]);
  });
});
