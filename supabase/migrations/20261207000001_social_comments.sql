-- Kouture Life OS — Instagram comments. The sync copies recent comments here;
-- Linda drafts replies; the owner taps Reply (her own action) or Ignore.

create table kouture.social_comments (
  id               uuid primary key default gen_random_uuid(),
  owner_id         uuid not null default auth.uid() references core.profiles (id) on delete cascade,
  platform         text not null check (platform in ('instagram', 'facebook', 'tiktok')),
  external_id      text not null check (length(external_id) between 1 and 100),
  post_external_id text not null check (length(post_external_id) between 1 and 100),
  username         text check (length(username) <= 100),
  body             text not null check (length(body) <= 2200),
  commented_at     timestamptz not null,
  status           text not null default 'new' check (status in ('new', 'drafted', 'replied', 'ignored')),
  draft            text check (length(draft) <= 2200),
  replied_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (owner_id, platform, external_id)
);
create index kouture_social_comments_open on kouture.social_comments (owner_id, status, commented_at desc);
alter table kouture.social_comments enable row level security;
create policy social_comments_owner_only on kouture.social_comments for all to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy social_comments_agent_read on kouture.social_comments for select to kouture_agent
  using (owner_id = auth.uid());
grant select, insert, update, delete on kouture.social_comments to authenticated;
grant select on kouture.social_comments to kouture_agent;
create trigger social_comments_audit after insert or update or delete on kouture.social_comments
  for each row execute function core.audit_row_change();
create trigger social_comments_updated_at before update on kouture.social_comments
  for each row execute function core.set_updated_at();
