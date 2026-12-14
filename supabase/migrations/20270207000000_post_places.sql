-- =====================================================================
-- Geotags 📍 on posts (the owner, 14 Dec 2026: "add the option to add geotags … to posts and peeks").
-- Safe to run more than once.
--
-- posts.place: the place shown under the poster's name, like "Kelso Beach · Milton" or just "Milton".
-- The app offers only what check-ins offer (src/lib/placeNames.ts): the area always, and for adults the one place
-- name the phone knows – never a street address, school, daycare, playground or hospital. The app never sends where
-- the phone is: only these words are saved. Who sees the place = who sees the post (it is a column of the post).
-- Peeks get their place as a sticker on the photo itself (nothing to save on the server).
--
-- The server checks again here:
-- * at most 80 characters, one line, no spaces at the ends;
-- * no street address, school, daycare, playground or hospital (private.check_in_place_ok, the check-ins rule);
-- * under 18 (or no birthday saved): only an area – no "Place · Area" (the app never offers one to them);
-- * the word filter for names.
-- Older copies of the app don't know the column: their posts simply have no place.
-- =====================================================================
begin;
set local lock_timeout = '15s';

alter table public.posts add column if not exists place text;

alter table public.posts drop constraint if exists posts_place_format;
alter table public.posts add constraint posts_place_format check (
  place is null
  or (place = btrim(place) and char_length(place) between 1 and 80 and place !~ '[[:cntrl:]]')
) not valid;
alter table public.posts validate constraint posts_place_format;

create or replace function private.check_post_place()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.place is null then return new; end if;
  if tg_op = 'UPDATE' and new.place is not distinct from old.place then return new; end if;
  if not private.check_in_place_ok(new.place) then
    raise exception 'That place can''t be shown – pick the area instead'
      using errcode = '23514', hint = 'post_place';
  end if;
  if private.age_group(new.user_id) is distinct from 'adult' and position('·' in new.place) > 0 then
    raise exception 'Only the area can be shown' using errcode = '23514', hint = 'post_place';
  end if;
  return new;
end;
$$;
revoke all on function private.check_post_place() from public, anon, authenticated;

drop trigger if exists posts_check_place on public.posts;
create trigger posts_check_place before insert or update of place on public.posts
  for each row execute function private.check_post_place();

drop trigger if exists word_filter_place on public.posts;
create trigger word_filter_place before insert or update of place on public.posts
  for each row execute function private.enforce_word_filter('place', 'name');

commit;
