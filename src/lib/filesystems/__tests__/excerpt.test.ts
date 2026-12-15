import { describe, it, expect } from "vitest";
import { cutText } from "@/components/chat/aj-chat-shell";
import { excerptText } from "../excerpt";

describe("excerptText", () => {
  it("returns a text that fits whole, with nothing to continue from", () => {
    expect(excerptText("hello", 10)).toEqual({ text: "hello", shown: 5, nextOffset: null });
    expect(excerptText("hello", 5)).toEqual({ text: "hello", shown: 5, nextOffset: null });
    expect(excerptText("", 10)).toEqual({ text: "", shown: 0, nextOffset: null });
  });

  it("marks a cut from the start exactly as the chat shell's cutText does", () => {
    const text = "abcdefghij".repeat(30);
    for (const max of [1, 7, 120, 299]) {
      const piece = excerptText(text, max);
      expect(piece.text).toBe(cutText(text, max).text);
      expect(piece.nextOffset).toBe(max);
    }
    expect(excerptText(text, 7).text).toBe("abcdefg\n…[truncated: first 7 of 300 characters shown]");
  });

  it("continues from an offset and says where the piece starts", () => {
    const text = "0123456789";

    expect(excerptText(text, 4, 4)).toEqual({
      text: "4567\n…[truncated: 4 of 10 characters shown, starting at offset 4]",
      shown: 4,
      nextOffset: 8,
    });
    // The last piece has no marker: it ends where the text ends.
    expect(excerptText(text, 4, 8)).toEqual({ text: "89", shown: 2, nextOffset: null });
  });

  it("gives the whole text back when the pieces are joined", () => {
    const text = Array.from({ length: 200 }, (_, i) => `line ${i} 😀`).join("\n");
    let read = "";
    let offset: number | null = 0;
    while (offset !== null) {
      const piece = excerptText(text, 97, offset);
      read += text.slice(offset, offset + piece.shown);
      expect(piece.text.startsWith(text.slice(offset, offset + piece.shown))).toBe(true);
      offset = piece.nextOffset;
    }
    expect(read).toBe(text);
  });

  it("does not end a piece on half of a surrogate pair", () => {
    const piece = excerptText("ab😀cd", 3);

    expect(piece.shown).toBe(2);
    expect(piece.nextOffset).toBe(2);
    expect(piece.text.startsWith("ab\n")).toBe(true);
    expect(excerptText("ab😀cd", 3, 2).text.startsWith("😀c\n")).toBe(true);
  });

  it("treats an offset outside the text as its nearest end", () => {
    expect(excerptText("hello", 10, -3)).toEqual({ text: "hello", shown: 5, nextOffset: null });
    expect(excerptText("hello", 10, 99)).toEqual({ text: "", shown: 0, nextOffset: null });
  });
});
