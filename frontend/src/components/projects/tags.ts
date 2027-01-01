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

export function withPendingTag(tags: string[], pending: string): string[] {
  const trimmed = pending.trim();
  return trimmed && !tags.includes(trimmed) ? [...tags, trimmed] : [...tags];
}
