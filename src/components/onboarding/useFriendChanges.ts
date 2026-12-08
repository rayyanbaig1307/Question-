import { useEffect } from 'react';

import { supabase } from '@/lib/supabase';

// ---------------------------------------------------------------------------
// Live friend changes for "Find your friends" (src/app/(app)/onboarding/friends.tsx).
//
// `onChange` runs each time one of your friendships or follows changes on the server while `active` is true:
// someone follows you or asks to, accepts your request, says no, or unfollows you. The server only sends rows you
// may see. Follows have a channel of their own, so a server without them yet can't stop the friend updates.
// The screen then loads your friends again, so a button never shows "Requested" for someone who is already
// your friend (tapping that would offer to cancel a request that is now a friendship).
//
// The Friends tab, /friends and /add-friends listen the same way.
// ---------------------------------------------------------------------------

// Each listener gets its own channel name. Two listeners on one name share a channel, and adding a listener to a
// channel that is already open makes the live-update library throw (see useIncomingRequestCount in lib/friends.ts).
let listenerNumber = 0;

export function useFriendChanges(me: string, active: boolean, onChange: () => void): void {
  useEffect(() => {
    if (!active) return;
    const number = ++listenerNumber;
    const channel = supabase
      .channel(`onboarding-friends-${me}-${number}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, () => onChange())
      .subscribe();
    const followsChannel = supabase
      .channel(`onboarding-follows-${me}-${number}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'follows' }, () => onChange())
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
      supabase.removeChannel(followsChannel);
    };
  }, [me, active, onChange]);
}
