// Phrases the narrator keeps coming back to: 2 to 4 word phrases found in at least two
// of the recent narrations ("ash rising", "cold air"). Hero, NPC and place names never
// count, so continuity is not discouraged.

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'but', 'by', 'do', 'does', 'for', 'from', 'has', 'have',
  'he', 'her', 'his', 'in', 'into', 'is', 'it', 'its', 'of', 'on', 'onto', 'or', 'out', 'over', 'she',
  'so', 'that', 'the', 'their', 'them', 'then', 'there', 'they', 'this', 'to', 'up', 'was', 'were',
  'what', 'when', 'where', 'which', 'while', 'with', 'you', 'your',
]);

const MIN_TEXTS = 2;
const MAX_PHRASES = 8;
const MIN_WORDS = 2;
const MAX_WORDS = 4;

const WORD_RE = /[\p{Letter}\p{Number}']+/gu;

const lowerWords = (text: string): string[] => (text.toLowerCase().match(WORD_RE) ?? []).map(word => word.replace(/^'+|'+$/g, '')).filter(Boolean);

// Words written only with a capital letter in the middle of a sentence are names
// ("First Hearth", "Pip"); a word that also appears in lower case is not.
function properNounWords(texts: string[]): Set<string> {
  const capitalized = new Set<string>();
  const lower = new Set<string>();
  for (const text of texts) {
    for (const sentence of text.split(/[.!?]+\s+|\n+/)) {
      const words = sentence.match(WORD_RE) ?? [];
      words.forEach((word, index) => {
        if (/^\p{Lowercase_Letter}/u.test(word)) {
          lower.add(word.toLowerCase());
        } else if (index > 0 && /^\p{Uppercase_Letter}/u.test(word)) {
          capitalized.add(word.toLowerCase());
        }
      });
    }
  }
  return new Set([...capitalized].filter(word => !lower.has(word)));
}

export function findOverusedPhrases(texts: readonly string[], names: readonly string[] = []): string[] {
  const usable = texts.filter(text => text.trim().length > 0);
  if (usable.length < MIN_TEXTS) {
    return [];
  }
  const nameWords = new Set([...names.flatMap(lowerWords), ...properNounWords(usable)]);
  const counts = new Map<string, number>();
  for (const text of usable) {
    const words = lowerWords(text);
    const seen = new Set<string>();
    for (let size = MIN_WORDS; size <= MAX_WORDS; size++) {
      for (let start = 0; start + size <= words.length; start++) {
        const phrase = words.slice(start, start + size);
        if (STOP_WORDS.has(phrase[0]) || STOP_WORDS.has(phrase[phrase.length - 1]) || phrase.some(word => nameWords.has(word))) {
          continue;
        }
        seen.add(phrase.join(' '));
      }
    }
    seen.forEach(phrase => counts.set(phrase, (counts.get(phrase) ?? 0) + 1));
  }
  const repeated = [...counts.entries()].filter(([, count]) => count >= MIN_TEXTS);
  // Keep the longest form: "ash streams upward" hides "ash streams" when both repeat as often.
  const kept = repeated.filter(([phrase, count]) =>
    !repeated.some(([other, otherCount]) => other !== phrase && otherCount >= count && ` ${other} `.includes(` ${phrase} `)));
  return kept
    .sort((a, b) => b[1] - a[1] || b[0].split(' ').length - a[0].split(' ').length || a[0].localeCompare(b[0]))
    .slice(0, MAX_PHRASES)
    .map(([phrase]) => phrase);
}
