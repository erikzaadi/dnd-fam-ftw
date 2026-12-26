// The longest text the website and MCP accept for each player-written field. Hero
// fields and the world description go into the AI prompt on every turn, so they stay
// short. Limits apply to writes only: older adventures with longer text still load.
export const TEXT_LIMITS = {
  heroName: 40,
  heroPronunciation: 40,
  heroClass: 40,
  heroSpecies: 40,
  heroQuirk: 120,
  heroGender: 30,
  heroHistory: 1_000,
  worldDescription: 2_000,
  dmPrep: 50_000,
  campaignAnswer: 4_000,
  playerAction: 600,
  aiHeroHint: 200,
  inviteMessage: 500,
  templateName: 80,
  templateDescription: 300,
} as const;

export type TextLimitField = keyof typeof TEXT_LIMITS;
