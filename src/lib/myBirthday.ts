import { useEffect, useState } from 'react';

import { fetchMyBirthday } from './birthday';

// ---------------------------------------------------------------------------
// Your saved birthday, for screens that only need to know whether your account is always private
// (lib/accountPrivacy.ts). Kept in memory while the app is open, and asked again each time a screen opens, so a
// birthday you just added or changed shows up next time.
// ---------------------------------------------------------------------------

const known = new Map<string, string | null>();

// Your birthday ('YYYY-MM-DD'), null when none is saved, undefined while it is still loading (or `me` is null).
export function useMyBirthday(me: string | null | undefined): string | null | undefined {
  const [day, setDay] = useState<{ me: string; day: string | null } | null>(
    me && known.has(me) ? { me, day: known.get(me) ?? null } : null,
  );
  useEffect(() => {
    if (!me) return;
    let live = true;
    fetchMyBirthday(me)
      .then((saved) => {
        known.set(me, saved);
        if (live) setDay({ me, day: saved });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [me]);
  if (!me) return undefined;
  if (day?.me === me) return day.day;
  return known.has(me) ? (known.get(me) ?? null) : undefined;
}
