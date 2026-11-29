-- Kouture Life OS — scheduled Instagram posts. The owner picks a time; every
-- five minutes pg_cron pings the app, which asks the database (with a secret
-- only the app can derive) for posts that are due, publishes them, and reports
-- back. No service-role key: the app reaches only these three functions, and
-- what they return is useless without the app's own key (tokens are sealed).

do $$
begin
  create extension if not exists pg_cron with schema pg_catalog;
  create extension if not exists pg_net with schema extensions;
exception when others then
  raise notice 'pg_cron/pg_net unavailable here (%); scheduled posts will wait for them', sqlerrm;
end $$;

create table kouture.scheduled_posts (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references core.profiles (id) on delete cascade,
  item_id     uuid not null references kouture.marketing_items (id) on delete cascade,
  publish_at  timestamptz not null,
  media_url   text not null check (media_url ~ '^https://' and length(media_url) <= 2000),
  media_kind  text not null check (media_kind in ('image', 'video')),
  status      text not null default 'pending'
                check (status in ('pending', 'publishing', 'done', 'failed', 'cancelled')),
  attempts    integer not null default 0 check (attempts between 0 and 10),
  last_error  text check (length(last_error) <= 500),
  claimed_at  timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner_id, item_id)
);
create index kouture_scheduled_posts_due on kouture.scheduled_posts (status, publish_at);

-- Where to ping, and a hash of the app's scheduler secret.
create table kouture.scheduler_config (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null default auth.uid() references core.profiles (id) on delete cascade,
  endpoint     text not null check (endpoint ~ '^https://[a-z0-9.-]+/api/cron/publish$'),
  secret_hash  text not null check (secret_hash ~ '^[0-9a-f]{64}$'),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (owner_id)
);

do $$
declare
  t text;
begin
  foreach t in array array['scheduled_posts', 'scheduler_config'] loop
    execute format('alter table kouture.%I enable row level security', t);
    execute format(
      'create policy %I on kouture.%I for all to authenticated
         using (owner_id = auth.uid()) with check (owner_id = auth.uid())',
      t || '_owner_only', t);
    execute format('grant select, insert, update, delete on kouture.%I to authenticated', t);
    execute format(
      'create trigger %I after insert or update or delete on kouture.%I
         for each row execute function core.audit_row_change()', t || '_audit', t);
    execute format(
      'create trigger %I before update on kouture.%I
         for each row execute function core.set_updated_at()', t || '_updated_at', t);
  end loop;
end $$;

-- The app calls the scheduler functions without a session. Schema usage alone
-- grants nothing: anon has no table privileges here (see 20_catalog.test.sql).
grant usage on schema kouture to anon;

-- Owner: record the endpoint and secret hash, and (re)start the five-minute ping.
-- Returns whether the ping is running (false where pg_cron isn't available).
create or replace function kouture.enable_post_scheduler(p_endpoint text, p_secret_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
begin
  if v_owner is null or current_setting('role', true) <> 'authenticated' then
    raise exception 'only the owner can turn on scheduling' using errcode = '42501';
  end if;
  insert into kouture.scheduler_config (owner_id, endpoint, secret_hash)
  values (v_owner, p_endpoint, p_secret_hash)
  on conflict (owner_id) do update
    set endpoint = excluded.endpoint, secret_hash = excluded.secret_hash
    where (kouture.scheduler_config.endpoint, kouture.scheduler_config.secret_hash)
          is distinct from (excluded.endpoint, excluded.secret_hash);
  if not exists (select 1 from pg_extension where extname = 'pg_cron')
     or not exists (select 1 from pg_extension where extname = 'pg_net') then
    return false;
  end if;
  execute format(
    'select cron.schedule(%L, %L, %L)',
    'kouture-scheduled-posts', '*/5 * * * *',
    format('select net.http_post(url := %L, body := ''{}''::jsonb, timeout_milliseconds := 60000)',
           p_endpoint));
  return true;
end $$;
revoke all on function kouture.enable_post_scheduler(text, text) from public;
grant execute on function kouture.enable_post_scheduler(text, text) to authenticated;

-- App (anonymous, with the secret): take up to three due posts and mark them
-- in progress. A post stuck "publishing" for 15 minutes is retried, 3 tries max.
create or replace function kouture.scheduler_claim(p_secret text)
returns table (
  id uuid, item_id uuid, media_url text, media_kind text, caption text,
  token_platform text, token_ciphertext text, token_expires_at timestamptz, instagram_id text
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_hash text := encode(sha256(convert_to(coalesce(p_secret, ''), 'UTF8')), 'hex');
begin
  return query
  with due as (
    select s.id
      from kouture.scheduled_posts s
      join kouture.scheduler_config c on c.owner_id = s.owner_id and c.secret_hash = v_hash
      join kouture.marketing_items m on m.id = s.item_id and m.published_at is null
     where s.publish_at <= now()
       and s.attempts < 3
       and (s.status = 'pending'
            or (s.status = 'publishing' and s.claimed_at < now() - interval '15 minutes'))
     order by s.publish_at
     limit 3
     for update of s skip locked
  ), claimed as (
    update kouture.scheduled_posts s
       set status = 'publishing', attempts = s.attempts + 1, claimed_at = now()
      from due
     where s.id = due.id
    returning s.id, s.owner_id, s.item_id, s.media_url, s.media_kind
  )
  select cl.id, cl.item_id, cl.media_url, cl.media_kind, m.caption,
         tk.platform, tk.token_ciphertext, tk.expires_at, tk.instagram_id
    from claimed cl
    join kouture.marketing_items m on m.id = cl.item_id
    left join lateral (
      select t.platform, t.token_ciphertext, t.expires_at, t.instagram_id
        from kouture.social_tokens t
       where t.owner_id = cl.owner_id and t.instagram_id is not null
       order by (t.platform = 'instagram') desc
       limit 1
    ) tk on true;
end $$;
revoke all on function kouture.scheduler_claim(text) from public;
grant execute on function kouture.scheduler_claim(text) to anon, authenticated;

-- App: report how a claimed post went. Recorded as Linda's work.
create or replace function kouture.scheduler_finish(
  p_secret text, p_id uuid, p_ok boolean, p_post_url text, p_error text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text := encode(sha256(convert_to(coalesce(p_secret, ''), 'UTF8')), 'hex');
  v_post kouture.scheduled_posts;
begin
  select s.* into v_post
    from kouture.scheduled_posts s
    join kouture.scheduler_config c on c.owner_id = s.owner_id and c.secret_hash = v_hash
   where s.id = p_id and s.status = 'publishing';
  if not found then
    raise exception 'no such post in progress' using errcode = '42501';
  end if;
  perform set_config('kouture.acting_agent', 'social_media_manager', true);
  if p_ok then
    update kouture.scheduled_posts set status = 'done', last_error = null where id = p_id;
    update kouture.marketing_items
       set status = 'published', published_at = now(),
           post_url = case when p_post_url ~ '^https://' then p_post_url end
     where id = v_post.item_id;
  else
    update kouture.scheduled_posts
       set status = case when v_post.attempts >= 3 then 'failed' else 'pending' end,
           last_error = left(coalesce(p_error, 'Instagram didn’t accept the post'), 500)
     where id = p_id;
  end if;
  perform set_config('kouture.acting_agent', '', true);
end $$;
revoke all on function kouture.scheduler_finish(text, uuid, boolean, text, text) from public;
grant execute on function kouture.scheduler_finish(text, uuid, boolean, text, text) to anon, authenticated;

-- App: save a renewed Instagram token (they last 60 days and are renewed early).
create or replace function kouture.scheduler_save_token(
  p_secret text, p_ciphertext text, p_expires_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text := encode(sha256(convert_to(coalesce(p_secret, ''), 'UTF8')), 'hex');
  v_owner uuid;
begin
  select owner_id into v_owner from kouture.scheduler_config where secret_hash = v_hash;
  if v_owner is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  update kouture.social_tokens
     set token_ciphertext = p_ciphertext, expires_at = p_expires_at
   where owner_id = v_owner and platform = 'instagram';
end $$;
revoke all on function kouture.scheduler_save_token(text, text, timestamptz) from public;
grant execute on function kouture.scheduler_save_token(text, text, timestamptz) to anon, authenticated;
