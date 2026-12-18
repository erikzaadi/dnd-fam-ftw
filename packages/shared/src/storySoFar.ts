// Other sections are private narrator instructions. Unlabelled summaries stay private.
export function storySoFar(summary?: string | null): string | null {
  const section = summary?.match(/(?:^|\n)[ \t]*STORY[ \t]+SO[ \t]+FAR[ \t]*:([\s\S]*?)(?=\b[A-Z][A-Z \t]*:|$)/);
  return section?.[1].trim() || null;
}
