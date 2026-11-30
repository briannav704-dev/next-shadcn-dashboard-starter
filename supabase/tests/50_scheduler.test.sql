-- Scheduled posts: only the app's secret claims due posts; finishing records Linda's work.
\set ON_ERROR_STOP on
set client_min_messages = warning;

set role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', false);
do $$
declare v_item uuid; v_ok boolean;
begin
  insert into kouture.marketing_items (title, channel, kind, status, caption)
  values ('Chrome set', 'instagram', 'post', 'scheduled', 'Chrome ✨') returning id into v_item;
  insert into kouture.social_tokens (platform, token_ciphertext, instagram_id, expires_at)
  values ('instagram', 'v1.sealed-for-scheduler', '1784', now() + interval '50 days')
  on conflict (owner_id, platform) do update set instagram_id = excluded.instagram_id;
  insert into kouture.scheduled_posts (item_id, publish_at, media_url, media_kind, media)
  values (v_item, now() - interval '1 minute', 'https://example.com/signed.jpg', 'image',
          '[{"url":"https://example.com/signed.jpg","kind":"image"},{"url":"https://example.com/2.mp4","kind":"video"}]');
  -- No pg_cron in the test database: the config is saved, the ping isn't running.
  v_ok := kouture.enable_post_scheduler('https://app.example.com/api/cron/publish',
            encode(sha256(convert_to('s3cret', 'UTF8')), 'hex'));
  if v_ok then raise exception 'FAIL: reported a ping without pg_cron'; end if;
  begin
    perform kouture.enable_post_scheduler('https://evil.example.com/steal', repeat('a', 64));
    raise exception 'FAIL: accepted an endpoint that is not the publish route';
  exception when check_violation then null;
  end;
end $$;
reset role;

set role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', false);
do $$
declare r record; n int := 0;
begin
  if exists (select 1 from kouture.scheduler_claim('wrong')) then
    raise exception 'FAIL: wrong secret claimed posts';
  end if;
  for r in select * from kouture.scheduler_claim('s3cret') loop
    n := n + 1;
    if r.caption <> 'Chrome ✨' or r.token_platform <> 'instagram' or r.instagram_id <> '1784'
       or jsonb_array_length(r.media) <> 2 then
      raise exception 'FAIL: claim returned the wrong post details';
    end if;
    perform kouture.scheduler_finish('s3cret', r.id, true, 'https://www.instagram.com/p/abc/', null);
  end loop;
  if n <> 1 then raise exception 'FAIL: expected one due post, got %', n; end if;
  if exists (select 1 from kouture.scheduler_claim('s3cret')) then
    raise exception 'FAIL: a finished post was claimed again';
  end if;
  begin
    perform 1 from kouture.scheduled_posts;
    raise exception 'FAIL: anon read scheduled posts';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

do $$ begin
  if not exists (select 1 from kouture.marketing_items
                 where title = 'Chrome set' and status = 'published'
                   and post_url = 'https://www.instagram.com/p/abc/' and published_at is not null) then
    raise exception 'FAIL: the post was not marked published';
  end if;
  if not exists (select 1 from core.audit_log where entity_type = 'marketing_items'
                 and actor_type = 'agent' and actor_id = 'social_media_manager') then
    raise exception 'FAIL: scheduled publishing not attributed to Linda';
  end if;
end $$;
select 'ok: scheduled posts are claimed with the secret only, once, and recorded as Linda''s work';
