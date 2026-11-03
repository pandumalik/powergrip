/**
 * Comma-separated tag auto-handler: every complete segment before the last comma
 * becomes a tag; the trailing segment stays in the input.
 */
export function splitCommaTags(value: string, existing: string[]): { tags: string[]; remainder: string } {
  if (!value.includes(',')) return { tags: existing, remainder: value };
  const parts = value.split(',');
  const tags = [...existing];
  for (let i = 0; i < parts.length - 1; i++) {
    const trimmed = parts[i].trim();
    if (trimmed && !tags.includes(trimmed)) tags.push(trimmed);
  }
  return { tags, remainder: parts[parts.length - 1] };
}

/** Returns the tag list with any pending (not yet committed) input appended. */
export function withPendingTag(tags: string[], pending: string): string[] {
  const trimmed = pending.trim();
  return trimmed && !tags.includes(trimmed) ? [...tags, trimmed] : [...tags];
}
