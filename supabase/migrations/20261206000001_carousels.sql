-- Kouture Life OS — carousel posts. A planned post's first photo/video stays on
-- marketing_items.media_path (the cover); slides 2–10 live here, in upload order.

create table kouture.post_media (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null default auth.uid() references core.profiles (id) on delete cascade,
  item_id    uuid not null references kouture.marketing_items (id) on delete cascade,
  path       text not null check (path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|mp4|mov)$'),
  kind       text not null check (kind in ('image', 'video')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index kouture_post_media_item on kouture.post_media (item_id, created_at);
alter table kouture.post_media enable row level security;
create policy post_media_owner_only on kouture.post_media for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
grant select, insert, update, delete on kouture.post_media to authenticated;
create trigger post_media_audit after insert or update or delete on kouture.post_media
  for each row execute function core.audit_row_change();
create trigger post_media_updated_at before update on kouture.post_media
  for each row execute function core.set_updated_at();

-- A scheduled post now carries every slide: [{"url": "...", "kind": "image"}, ...].
alter table kouture.scheduled_posts
  add column media jsonb not null default '[]'::jsonb
    check (jsonb_typeof(media) = 'array' and jsonb_array_length(media) <= 10);

-- Same as before, plus the slides. The return type changes, so drop first.
drop function if exists kouture.scheduler_claim(text);
create function kouture.scheduler_claim(p_secret text)
returns table (
  id uuid, item_id uuid, media_url text, media_kind text, media jsonb, caption text,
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
    returning s.id, s.owner_id, s.item_id, s.media_url, s.media_kind, s.media
  )
  select cl.id, cl.item_id, cl.media_url, cl.media_kind, cl.media, m.caption,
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
