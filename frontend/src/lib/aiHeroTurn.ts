import { isAiHero } from '@dnd-fam-ftw/shared';
import type { Character, Session, TurnResult } from '../types';

// Marks a turn the AI played for its AI hero (#376), so the log tells it apart from family turns.
export const aiPlayedLine = (turn: TurnResult, party: Character[]): string => {
  if (!turn.playedByAi) {
    return '';
  }
  const hero = turn.characterId ? party.find(c => c.id === turn.characterId) : undefined;
  return hero ? `[AI played ${hero.name}'s turn]` : '[AI played this turn]';
};

export interface AiHeroTurnState {
  hero: Character;
  // One key per turn: the latest turn and the hero who is up, so a settings change keeps it.
  key: string;
  // Every family hero is down: no countdown, the AI hero waits for the family to let it act.
  familyHeroesDown: boolean;
}

// The AI hero who is up and may take its turn (#381), or null when a family hero is up,
// the adventure is over or the party has no AI heroes.
export const aiHeroTurnState = (session: Session | null | undefined, history: TurnResult[]): AiHeroTurnState | null => {
  if (!session || session.gameOver || (session.adventure && session.adventure.status !== 'active')) {
    return null;
  }
  const hero = session.party.find(member => member.id === session.activeCharacterId);
  if (!hero || !isAiHero(hero)) {
    return null;
  }
  return {
    hero,
    key: `${session.id}:${history.at(-1)?.id ?? 'none'}:${hero.id}`,
    familyHeroesDown: !session.party.some(member => !isAiHero(member) && member.status !== 'downed'),
  };
};

const normalizeCommand = (text: string) => text.trim().toLowerCase().replace(/[.,!?;:'"]/g, '').replace(/\s+/g, ' ');

// "go", "act now", "let Bramble act" or "let the AI act": play the AI hero's turn now.
// Only asked while an AI hero is up, so "go" stays an ordinary action otherwise.
export const isLetAiActCommand = (text: string, hero: Pick<Character, 'name'>): boolean => {
  const said = normalizeCommand(text);
  const name = normalizeCommand(hero.name);
  const first = name.split(' ')[0];
  const phrases = ['go', 'act now', 'let ai act', 'let the ai act', `let ${name} act`, `let ${first} act`, `${first} go`, `go ${first}`];
  return phrases.includes(said);
};
