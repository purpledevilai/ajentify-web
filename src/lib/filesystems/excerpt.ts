/**
 * A bounded piece of a file's text for Aj, whose conversation has a limited
 * size: at most `max` characters starting at `offset`. A cut is marked on a
 * line of its own, the way `cutText` in the chat shell marks one, so the
 * model can tell the marker from the file's own text.
 *
 * Offsets count UTF-16 code units, as JavaScript strings do. `nextOffset` is
 * where the next piece starts; null when this piece reaches the end.
 */
export function excerptText(
  text: string,
  max: number,
  offset: number = 0
): { text: string; shown: number; nextOffset: number | null } {
  const total = text.length;
  const start = Math.min(Math.max(0, offset), total);
  let end = Math.min(total, start + Math.max(0, max));
  if (end >= total) {
    return { text: text.slice(start), shown: total - start, nextOffset: null };
  }
  // Do not end on half of a surrogate pair.
  const last = end > start ? text.charCodeAt(end - 1) : 0;
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  const shown = end - start;
  const marker =
    start === 0
      ? `first ${shown} of ${total} characters shown`
      : `${shown} of ${total} characters shown, starting at offset ${start}`;
  return {
    text: `${text.slice(start, end)}\n…[truncated: ${marker}]`,
    shown,
    nextOffset: end,
  };
}
