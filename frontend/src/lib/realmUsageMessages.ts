// What the app tells a limited realm that has run out for the day. RealmUsageNotice shows
// these during play; the campaign wizard's fill buttons show the text one on a refusal.
export type RealmUsageKind = 'text' | 'pictures';

export const REALM_USAGE_MESSAGES: Record<RealmUsageKind, string> = {
  pictures: "The realm's painters are resting until tomorrow. Your story keeps going without pictures.",
  text: "Your party's adventure energy is spent for today. It refills tomorrow.",
};
