import { supabase } from './supabase';

// Which notifications you want. Saved in the database, so the server knows what to send you.
export type NotificationPrefs = {
  messages: boolean;
  friend_requests: boolean;
  likes: boolean;
  comments: boolean;
  drops: boolean;
  // "🔴 Sam is live" (only sent to phones that can open a live).
  lives: boolean;
  // Plans for picked friends (saved as pull ups): "Sam invited you: 🍔 Food at 7", "Sam is in for 🍔 Food" and
  // "Sam called off the pull up". Shown in Settings as "Plan invites".
  pull_ups: boolean;
  // Plans for all friends 📋: "Sam invited you: 🍔 Food at 7" and "Sam is in for 🍔 Food" (on your plan). Shown in
  // Settings as "Friends' plans".
  plans: boolean;
};

// The words Settings shows for the two Plans switches (since the Plans tab, 18 Dec 2026). The saved names
// (`pull_ups`, `plans`) are unchanged, so nobody's choice is lost.
export const PLAN_PREF_WORDS = {
  pull_ups: { title: 'Plan invites', subtitle: "When a friend invites you to a plan, and who's in on yours" },
  plans: { title: "Friends' plans", subtitle: "Plans your friends make for everyone, and who's in on yours" },
} as const;

export const ALL_ON: NotificationPrefs = {
  messages: true,
  friend_requests: true,
  likes: true,
  comments: true,
  drops: true,
  lives: true,
  pull_ups: true,
  plans: true,
};

// Does the server have the "Plan invites" setting (it was "Pull up invites")? Learned from your saved settings: a server from before Pull
// up has no `pull_ups` column, and saving one it doesn't have would make every switch in Settings fail.
let pullUpColumnSeen = false;
// The same for the "Friends' plans" setting (it was "New plans", Plans 📋): a server from before Plans has no `plans` column.
let plansColumnSeen = false;

export async function fetchNotificationPrefs(me: string): Promise<NotificationPrefs> {
  // Every column ('*'), so a server from before lives, Pull up or Plans (no `lives`, `pull_ups` or `plans` column yet)
  // still answers.
  const { data, error } = await supabase.from('notification_prefs').select('*').eq('user_id', me).maybeSingle();
  if (error) throw error;
  if (!data) return ALL_ON; // nothing saved yet = everything on
  pullUpColumnSeen = 'pull_ups' in data;
  plansColumnSeen = 'plans' in data;
  const row = data as Partial<NotificationPrefs>;
  const on = (value: unknown) => value !== false;
  return {
    messages: on(row.messages),
    friend_requests: on(row.friend_requests),
    likes: on(row.likes),
    comments: on(row.comments),
    drops: on(row.drops),
    lives: on(row.lives), // missing (an older server) = on
    pull_ups: on(row.pull_ups), // missing (an older server) = on
    plans: on(row.plans), // missing (an older server) = on
  };
}

// `serverHasPullUps` / `serverHasPlans`: the app already knows the server has Pull up (src/lib/pullUp.ts) or Plans
// (src/lib/plans.ts), so that setting is saved even when you had nothing saved yet. Otherwise each is only saved when
// your saved settings already had it.
export async function saveNotificationPrefs(
  me: string,
  prefs: NotificationPrefs,
  serverHasPullUps = false,
  serverHasPlans = false,
): Promise<void> {
  const { pull_ups: pullUps, plans, ...rest } = prefs;
  const row = {
    ...rest,
    ...(pullUpColumnSeen || serverHasPullUps ? { pull_ups: pullUps } : {}),
    ...(plansColumnSeen || serverHasPlans ? { plans } : {}),
  };
  const { error } = await supabase
    .from('notification_prefs')
    .upsert({ user_id: me, ...row, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
  if (error) throw error;
}
