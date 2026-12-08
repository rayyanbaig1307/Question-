import { serverFailure } from './errors';
import { supabase } from './supabase';

// The server side of "Specific people" (see lib/audience.ts for the whole feature): a post or story for the friends
// you ticked says `list:<id>`, and the server keeps who is on that list
// (supabase/migrations/20270124000000_post_audience_people.sql).
// Kept apart from lib/audience.ts so saving a post (lib/posts.ts, lib/outbox.ts) only pulls in this little file.

// The most friends one post can be shared with by ticking them (the server's limit too).
export const AUDIENCE_PEOPLE_MAX = 50;

const LIST = /^list:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

// The list a post or story was shared with, or null when it is for all friends or close friends.
export function audienceList(audience: string | null | undefined): string | null {
  return audience?.match(LIST)?.[1] ?? null;
}

// Saves who a "Specific people" post is for. Safe to call again for the same list (a send that is tried again):
// the server keeps the list exactly as it was first made.
export async function saveAudienceList(me: string, list: string, people: string[]): Promise<void> {
  const { error, status } = await supabase.rpc('save_audience_list', { list, people, expected_user_id: me });
  if (error) throw serverFailure(error, status);
}

// Just before a post or story is saved: if it is for specific people, make sure its list is on the server.
// Does nothing for Friends and followers (or Everyone) and Close friends.
export async function prepareAudience(me: string, audience: string | null | undefined, people: string[] | undefined): Promise<void> {
  const list = audienceList(audience);
  if (list && people && people.length > 0) await saveAudienceList(me, list, people);
}
