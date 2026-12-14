// The origin story opens an adventure. It shows on the first load of the opening turn
// (or when that turn arrives in a reload of an empty adventure), and after a quick start
// as soon as the story is stored, while the opening turn is still being written.
export const showsOriginOnLoad = ({ initial, wasEmpty, turns, hasOriginStory }: {
  initial: boolean;
  wasEmpty: boolean;
  turns: number;
  hasOriginStory: boolean;
}): boolean => ((initial || wasEmpty) && turns === 1) || (initial && turns === 0 && hasOriginStory);

// Where the opening turn stands while the origin story is shown.
export type OpeningState = 'ready' | 'pending' | 'failed';

export const openingState = (turns: number, error: string | null): OpeningState => {
  if (turns > 0) {
    return 'ready';
  }
  return error ? 'failed' : 'pending';
};
