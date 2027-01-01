import { supabase } from './supabase';

// Bring 5 friends, get 3 months of Peekaboo+ free 🎁 (20270305000000_invite_rewards.sql).
// A friend counts when their brand-new account says who invited them ("Who invited you?" – your username).
// The server counts and gives the months; the app only shows it.

export type InviteReward = {
  // How many friends joined with your username, in all.
  friends: number;
  // Friends needed for each reward (5), and the months each reward gives (3).
  need: number;
  months: number;
  // How many rewards you got so far.
  rewards: number;
  // Your free months run until then (null = none right now).
  giftUntil: string | null;
  // Your account is new and you haven't said who invited you yet.
  canSay: boolean;
};

// A server without this part (older database): the app shows nothing about it.
const NOT_HERE = new Set(['PGRST202', 'PGRST205', '42883', '42P01']);
const count = (value: unknown, otherwise: number) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : otherwise);

// null = this server doesn't have invite rewards.
export async function fetchInviteReward(): Promise<InviteReward | null> {
  const { data, error } = await supabase.rpc('my_invite_reward');
  if (error) {
    if (error.code && NOT_HERE.has(error.code)) return null;
    throw error;
  }
  const row = (data ?? {}) as Record<string, unknown>;
  return {
    friends: count(row.friends, 0),
    need: Math.max(1, count(row.need, 5)),
    months: Math.max(1, count(row.months, 3)),
    rewards: count(row.rewards, 0),
    giftUntil: typeof row.gift_until === 'string' ? row.gift_until : null,
    canSay: row.can_say === true,
  };
}

// "Who invited you?" – once, for a new account. Throws the server's own words when it can't be done
// ("We couldn't find that username", "You already said who invited you" …).
export async function sayWhoInvitedMe(me: string, username: string): Promise<void> {
  const { error } = await supabase.rpc('say_who_invited_me', { inviter_username: username, expected_user_id: me });
  if (error) throw error;
}

// How many friends are still missing for the next reward (5, 4, … 1).
export function friendsToGo(reward: Pick<InviteReward, 'friends' | 'need'>): number {
  return reward.need - (reward.friends % reward.need);
}
