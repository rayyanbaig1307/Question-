-- =====================================================================
-- Word filters off (the owner, 14 Dec 2026: "Don't put filters – allow all written words to be typed and sent",
-- after being told that Apple's rule 1.2 asks apps with public posts to filter objectionable content, and that
-- Communities are open to under-18s; the owner chose "Remove every filter").
-- Safe to run more than once.
--
-- * One switch: private.word_filter_on() says false. private.blocked_word – used by every word check on the server
--   (usernames, names, bios, captions, comments, hit ups, group names, polls, check-ins, profile links, communities…)
--   – now asks it first, so all of them let every word through. The checks themselves are kept as
--   private.blocked_word_always, so turning the filter back on is one line: make word_filter_on() say true.
-- * Communities: no word checks (they come back with the switch). Only links and phone numbers are still refused there (a community is open to
--   strangers and under-18s – this stops people handing out contact details; not about words).
-- * Live comments: no word checks (they come back with the switch).
-- * Kept as they are: the dare rules (dares are only in the older App Store app), the place rules for locations
--   (no addresses, schools, playgrounds or hospitals) and reports, blocks and hiding after 3 reports.
-- The app has the same switch: WORD_FILTER_ON in src/lib/cleanWords.ts.
-- =====================================================================
begin;
set local lock_timeout = '15s';

create or replace function private.word_filter_on()
returns boolean language sql stable parallel safe set search_path = '' as $$
  select false;
$$;
revoke all on function private.word_filter_on() from public, anon, authenticated;

-- Keep the real check under a new name (only the first time this runs).
do $$
begin
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'private' and p.proname = 'blocked_word_always'
  ) then
    alter function private.blocked_word(text, text) rename to blocked_word_always;
  end if;
end $$;
revoke all on function private.blocked_word_always(text, text) from public, anon, authenticated;

create or replace function private.blocked_word(value text, place text)
returns text language sql stable strict parallel safe set search_path = '' as $$
  select case when private.word_filter_on() then private.blocked_word_always(value, place) end;
$$;
revoke all on function private.blocked_word(text, text) from public, anon, authenticated;

-- Links and phone numbers (the same rules as the dare check's spam part, src/lib/dareSafety.ts SPAM_RAW).
create or replace function private.link_or_number(value text)
returns boolean language sql immutable strict parallel safe set search_path = '' as $$
  select lower(value) ~ 'https?://'
      or lower(value) ~ 'www\.'
      or lower(value) ~ '[a-z0-9-]+\.(com|net|org|io|ly|gg|xyz|me|co|app|link|ru|tk|info|biz)( |/|$)'
      or lower(value) ~ '[0-9][0-9 -]{6,}[0-9]';
$$;
revoke all on function private.link_or_number(text) from public, anon, authenticated;

create or replace function private.check_community_text(value text)
returns void language plpgsql stable set search_path = '' as $$
declare
  problem text;
begin
  if value is null or char_length(value) > 2000 then return; end if;
  -- The filter switched back on: the checks as they were.
  if private.word_filter_on() then
    problem := private.dare_problem(value);
    if problem is not null then
      raise exception '%', private.community_problem_message(problem) using errcode = '23514', hint = 'community_' || problem;
    end if;
    return;
  end if;
  if private.link_or_number(value) then
    raise exception '%', private.community_problem_message('spam') using errcode = '23514', hint = 'community_spam';
  end if;
end;
$$;
revoke all on function private.check_community_text(text) from public, anon, authenticated;

create or replace function public.send_live_comment(live uuid, comment text)
returns public.live_comments language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  l public.lives%rowtype;
  access text;
  clean text;
  problem text;
  last_one public.live_comments%rowtype;
  saved public.live_comments%rowtype;
begin
  if me is null then
    perform private.live_fail('live_login');
  end if;
  -- One at a time per person and live, so two quick taps can't both get past slow mode.
  perform pg_advisory_xact_lock(hashtextextended('live_comment:' || coalesce(live::text, '') || ':' || me::text, 0));
  access := private.live_access(live, me);
  if access = 'ended' then
    perform private.live_fail('live_not_on');
  end if;
  if access not in ('host', 'cohost', 'viewer') or (access = 'viewer' and not private.connected(live, me)) then
    perform private.live_fail('live_not_watching');
  end if;
  select * into l from public.lives x where x.id = live;
  if not l.comments_on and access <> 'host' then
    perform private.live_fail('live_comments_off');
  end if;
  clean := btrim(regexp_replace(coalesce(comment, ''), '\s+', ' ', 'g'));
  if char_length(clean) not between 1 and 150 then
    perform private.live_fail('live_comment_size');
  end if;
  -- 14 Dec 2026: no word checks on live comments while the word filter is off (the owner: "allow all written words").
  if private.word_filter_on() then
    if private.blocked_word_always(clean, 'content') is not null then
      perform private.live_fail('live_comment_word');
    end if;
    problem := private.dare_problem(clean);
    if problem is not null then
      perform private.live_fail('live_comment_' || problem);
    end if;
  end if;
  select * into last_one from public.live_comments c
   where c.live_id = live and c.user_id = me order by c.created_at desc limit 1;
  if found and last_one.created_at > now() - interval '3 seconds' then
    perform private.live_fail('live_comment_slow');
  end if;
  if found and last_one.deleted_at is null and lower(last_one.body) = lower(clean) then
    perform private.live_fail('live_comment_same');
  end if;
  if (select count(*) from public.live_comments c where c.live_id = live and c.user_id = me) >= 100 then
    perform private.live_fail('live_comment_limit');
  end if;
  if (select count(*) from public.live_comments c
       where c.live_id = live and c.created_at > now() - interval '10 seconds') >= 30 then
    perform private.live_fail('live_comment_busy');
  end if;
  insert into public.live_comments (live_id, user_id, name, avatar_path, body)
  select live, me, coalesce(private.push_name(me), 'Someone'), p.avatar_path, clean
    from public.profiles p where p.id = me
  returning * into saved;
  return saved;
end;
$$;

commit;
