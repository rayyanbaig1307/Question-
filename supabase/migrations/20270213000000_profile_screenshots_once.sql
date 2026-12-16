-- ---------------------------------------------------------------------
-- Screenshots of a profile 📸: one notification per person (the owner, 16 Dec 2026: "Put a limit on the
-- screenshots though to one notification per user"). Safe to run more than once.
--
-- Before: the profile's owner got a push for the same person's screenshots at most once every 30 minutes.
-- Now: only that person's FIRST screenshot of your profile sends a push. Their later ones are still counted
-- (the number and the list in the app go up), but they send nothing more.
--
-- The one notification is only "used up" when there was a phone to send it to: if the owner has no phone signed
-- up for notifications yet, the next screenshot by that person (after they turn notifications on) sends it.
-- People who already got one before this change (pushed_at is set) get no second one.
--
-- To undo: run public.record_profile_screenshot from 20270212000000_profile_screenshots.sql again.
-- ---------------------------------------------------------------------
begin;
set local lock_timeout = '5s';

create or replace function public.record_profile_screenshot(person uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
begin
  if me is null or person is null or person = me then
    return;
  end if;
  if not exists (select 1 from public.profiles p where p.id = person)
     or not exists (select 1 from public.profiles p where p.id = me) then
    return;
  end if;
  if private.is_banned(me) or private.is_banned(person) or private.is_blocked(me, person) then
    return;
  end if;

  -- Every screenshot is counted.
  insert into private.profile_screenshots as s (owner_id, taker_id) values (person, me)
  on conflict (owner_id, taker_id) do update set times = s.times + 1, last_at = now();

  -- One notification per person: only while none was sent about this person yet, and only when the owner has a
  -- phone to send it to. (Two screenshots at the same moment: the second waits for the first, then sees it is
  -- already marked, so still only one push.)
  if not exists (select 1 from public.push_tokens t where t.user_id = person) then
    return;
  end if;
  update private.profile_screenshots s set pushed_at = now()
   where s.owner_id = person and s.taker_id = me and s.pushed_at is null;
  if found then
    perform private.send_push(
      person, 'screenshots',
      '📸 Someone screenshotted your profile',
      case when private.is_plus(person) then 'Tap to see who 👀' else 'See who with Glimpse+ ⭐' end,
      jsonb_build_object('type', 'profile_screenshots')
    );
  end if;
end;
$$;
revoke all on function public.record_profile_screenshot(uuid) from public, anon;
grant execute on function public.record_profile_screenshot(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
