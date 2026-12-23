// Shapes of the rows stored in Supabase (see supabase/migrations).

export type Profile = {
  id: string;
  username: string;
  display_name: string;
  bio: string;
  avatar_path: string | null;
  is_private: boolean;
  location_sharing: boolean;
  created_at: string;
  updated_at: string;
  // 🔊 Your own sound: a file in the "sounds" store (lib/sounds.ts).
  sound_path?: string | null;
  // Profile song: just its details and Apple links (a 30-second preview + the full song on Apple Music).
  song_title?: string | null;
  song_artist?: string | null;
  song_artwork_url?: string | null;
  song_preview_url?: string | null;
  song_link_url?: string | null;
  // Who can hit you up 👋 (Settings → Who can hit me up).
  hit_ups_from?: HitUpsFrom;
};

export type HitUpsFrom = 'everyone' | 'friends_of_friends' | 'nobody';

// Photos and videos are stored the same way. A video also has a still picture from it (poster) and, if you
// added text or stickers, a see-through picture with them (overlay) that's shown on top while it plays.
// Who a story or post is for: everyone who can normally see it, only your close friends, or only the friends
// you ticked for this one (`list:<id>` – the server keeps who is on the list; see lib/audience.ts).
export type Audience = 'everyone' | 'close_friends' | `list:${string}`;

export type MediaFields = {
  media_path: string;
  media_type: 'photo' | 'video';
  poster_path: string | null;
  overlay_path: string | null;
};

export type Post = MediaFields & {
  id: string;
  user_id: string;
  caption: string;
  // Peekaboo drop posts: the day of the drop, how many seconds after the drop it was posted,
  // and a tiny blurry preview shown to friends who haven't posted their own drop yet.
  drop_day: string | null;
  drop_late_seconds: number | null;
  // ⏰ Peekaboo+ drop rewind: this late drop was posted without the "late" label (set by the server).
  drop_rewound?: boolean;
  blur_path: string | null;
  audience?: Audience;
  // 📸📸 A post with several photos and videos: the ones AFTER the first (read them with lib/postItems.ts).
  // Missing or empty for a normal post.
  more?: MediaFields[] | null;
  // 🔊 Your own sound: a file in the "sounds" store (lib/sounds.ts).
  sound_path?: string | null;
  // 🎵 A song on the post: just its details and Apple links, like a profile song (read it with songOf, lib/songs.ts).
  song_title?: string | null;
  song_artist?: string | null;
  song_artwork_url?: string | null;
  song_preview_url?: string | null;
  song_link_url?: string | null;
  // 📍 The place under the poster's name ("Kelso Beach · Milton" or "Milton"), or nothing (lib/geotag.ts).
  place?: string | null;
  created_at: string;
  // Asked for along with a drop post: true while a Group Peek you share with them is still waiting on someone.
  group_hold?: boolean | null;
  // Asked for along with your own drop posts: how many friends revealed it, and how many scrolled past.
  peek_stats?: { revealed: number; passed: number } | null;
};

export type PostWithAuthor = Post & { author: Profile | null };

export type Story = MediaFields & {
  id: string;
  user_id: string;
  audience?: Audience;
  created_at: string;
  expires_at: string;
};

// Down now 🟢 (20270104000000_down_now.sql): a friend (or you) is free to hang out until `until`.
// The server sets the times and never sends one that has ended. `id` is new each time it's turned on.
// The app only asks for id, user_id and until.
export type DownNow = {
  id: string;
  user_id: string;
  until: string;
  started_at?: string;
};

// Pull up 📍 (20270105000000_pull_up.sql): an invite to a hangout, with a short note, a place and a time.
// The server sets the times: it ends 6 hours after `starts_at`, and one that has ended is never sent.
// An invited friend's answer: still 'waiting', 'going' ("I'm coming") or 'cant' ("Can't make it").
export type PullUpAnswer = 'waiting' | 'going' | 'cant';

// One invited friend. The sender gets everyone; an invited friend gets their own row, plus the rows of other
// invited people only if they're friends with them too. `person` is null for someone you can't see any more
// (for example they blocked you) – the app skips those.
export type PullUpInvitee = {
  id: string;
  user_id: string;
  answer: PullUpAnswer;
  answered_at: string | null;
  person: Profile | null;
};

// The totals (`invited_count`, `going_count`, `cant_count`) count everyone invited, also the people whose
// names you can't see.
export type PullUp = {
  id: string;
  sender_id: string;
  note: string;
  place: string;
  starts_at: string;
  ends_at: string;
  created_at: string;
  invited_count: number;
  going_count: number;
  cant_count: number;
  sender: Profile | null;
  invitees: PullUpInvitee[];
};

// Plans 📋 (20270106000000_plans.sql). The server sets expires_at and never sends one that is over: a plan made on
// the Plans tab stays until 3 hours after its start; one from the older app goes at its time, or 24 h after posting.
// Who's in: the poster sees everyone; a friend sees their own row, and other people only if they're friends with them
// too. `person` is null for someone you can't see any more (for example they blocked you) – the app skips those.
export type PlanJoin = { id: string; user_id: string; created_at: string; person: Profile | null };

// `joined_count` counts everyone who is in, also the people whose names you can't see. `starts_at` is null for a plan
// with no set time.
export type Plan = {
  id: string;
  user_id: string;
  note: string;
  // Where (20270214000000_plans_tab.sql). Empty text = no place. On a server from before the Plans tab the column
  // isn't there; the app then fills in empty text (src/lib/plans.ts), so this is always text.
  place: string;
  starts_at: string | null;
  expires_at: string;
  created_at: string;
  joined_count: number;
  poster: Profile | null;
  joins: PlanJoin[];
};

// Quick polls in group chats 📊 (20270107000000_group_polls.sql). A poll is a group chat message of kind 'text': its
// body is a readable version for older app versions, and these columns on the same row hold the poll itself. Only the
// server writes them. All four are null on other messages, and missing on a server without polls.
// poll_counts: the votes for each option, in the same order as poll_options. poll_closed_at: null while it's open.
export type GroupPollColumns = {
  poll_question: string | null;
  poll_options: string[] | null;
  poll_counts: number[] | null;
  poll_closed_at: string | null;
};

// One row of group_poll_votes: your own vote on a poll (you can only ever read your own). choice: 0 = the first option.
export type GroupPollVote = { message_id: string; user_id: string; choice: number; created_at: string };

// What vote_group_poll sends back: the new totals, your vote (null = none) and when it was closed (always null here,
// because a closed poll refuses votes).
export type GroupPollVoteResult = { counts: number[]; mine: number | null; closed_at: string | null };

export type ReportContentType =
  | 'user'
  | 'post'
  | 'story'
  | 'message'
  | 'group_message'
  | 'comment'
  // Lives 🔴: a live (the host or the co-host, whoever is reported) or one comment in a live.
  | 'live'
  | 'live_comment';
