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
  // Pull up 📍: "Sam invited you to pull up", "Sam is coming" and "Sam called off the pull up".
  pull_ups: boolean;
};

export const ALL_ON: NotificationPrefs = {
  messages: true,
  friend_requests: true,
  likes: true,
  comments: true,
  drops: true,
  lives: true,
  pull_ups: true,
};

// Does the server have the "Pull up invites" setting? Learned from your saved settings: a server from before Pull
// up has no `pull_ups` column, and saving one it doesn't have would make every switch in Settings fail.
let pullUpColumnSeen = false;

export async function fetchNotificationPrefs(me: string): Promise<NotificationPrefs> {
  // Every column ('*'), so a server from before lives or Pull up (no `lives` or `pull_ups` column yet) still answers.
  const { data, error } = await supabase.from('notification_prefs').select('*').eq('user_id', me).maybeSingle();
  if (error) throw error;
  if (!data) return ALL_ON; // nothing saved yet = everything on
  pullUpColumnSeen = 'pull_ups' in data;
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
  };
}

// `serverHasPullUps`: the app already knows the server has Pull up (src/lib/pullUp.ts), so the setting is saved
// even when you had nothing saved yet. Otherwise it's only saved when your saved settings already had it.
export async function saveNotificationPrefs(me: string, prefs: NotificationPrefs, serverHasPullUps = false): Promise<void> {
  const { pull_ups: pullUps, ...rest } = prefs;
  const row = pullUpColumnSeen || serverHasPullUps ? { ...rest, pull_ups: pullUps } : rest;
  const { error } = await supabase
    .from('notification_prefs')
    .upsert({ user_id: me, ...row, updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
  if (error) throw error;
}
