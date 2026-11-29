-- Kouture Life OS — Linda, the Social Media Manager, and the stats she reads.
-- The owner connects Instagram + Facebook once; the app server pulls post and
-- follower numbers with that connection. The connection itself (an encrypted
-- access token) is owner-only: agents read the numbers, never the token.

-- A new team member.
alter table kouture.agent_tasks drop constraint agent_tasks_agent_key_check;
alter table kouture.agent_tasks add constraint agent_tasks_agent_key_check check (agent_key in (
  'ceo', 'marketing_director', 'finance_manager', 'operations_manager', 'client_relations',
  'inventory_manager', 'business_analyst', 'social_media_manager'));
alter table kouture.agent_messages drop constraint agent_messages_agent_key_check;
alter table kouture.agent_messages add constraint agent_messages_agent_key_check check (agent_key in (
  'ceo', 'marketing_director', 'finance_manager', 'operations_manager', 'client_relations',
  'inventory_manager', 'business_analyst', 'social_media_manager'));

-- Connected accounts: who, how many followers, and how the last sync went.
create table kouture.social_accounts (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null default auth.uid() references core.profiles (id) on delete cascade,
  platform       text not null check (platform in ('instagram', 'facebook', 'tiktok')),
  external_id    text not null check (length(external_id) between 1 and 100),
  username       text check (length(username) <= 200),
  followers      integer check (followers >= 0),
  posts_count    integer check (posts_count >= 0),
  last_synced_at timestamptz,
  sync_ok        boolean,
  sync_message   text check (length(sync_message) <= 500),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (owner_id, platform)
);

-- Recent posts and how each one did.
create table kouture.social_posts (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references core.profiles (id) on delete cascade,
  platform    text not null check (platform in ('instagram', 'facebook', 'tiktok')),
  external_id text not null check (length(external_id) between 1 and 100),
  posted_at   timestamptz not null,
  media_type  text not null default 'post' check (media_type in ('post', 'carousel', 'reel', 'video', 'story')),
  caption     text check (length(caption) <= 2200),
  permalink   text check (permalink ~ '^https://'),
  likes       integer not null default 0 check (likes >= 0),
  comments    integer not null default 0 check (comments >= 0),
  saves       integer check (saves >= 0),
  shares      integer check (shares >= 0),
  reach       integer check (reach >= 0),
  views       integer check (views >= 0),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner_id, platform, external_id)
);
create index kouture_social_posts_recent on kouture.social_posts (owner_id, posted_at desc);

-- One follower count per platform per day, for the growth trend.
create table kouture.social_followers (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null default auth.uid() references core.profiles (id) on delete cascade,
  platform   text not null check (platform in ('instagram', 'facebook', 'tiktok')),
  day        date not null,
  followers  integer not null check (followers >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, platform, day)
);

-- The connection. Encrypted by the app server; the key never reaches the database.
create table kouture.social_tokens (
  id                uuid primary key default gen_random_uuid(),
  owner_id          uuid not null default auth.uid() references core.profiles (id) on delete cascade,
  platform          text not null check (platform in ('meta', 'tiktok')),
  token_ciphertext  text not null check (length(token_ciphertext) between 20 and 4000),
  page_id           text check (length(page_id) <= 100),
  instagram_id      text check (length(instagram_id) <= 100),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (owner_id, platform)
);

do $$
declare
  t text;
begin
  foreach t in array array['social_accounts', 'social_posts', 'social_followers', 'social_tokens'] loop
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
  -- Agents read the numbers, never the connection.
  foreach t in array array['social_accounts', 'social_posts', 'social_followers'] loop
    execute format(
      'create policy %I on kouture.%I for select to kouture_agent using (owner_id = auth.uid())',
      t || '_agent_read', t);
    execute format('grant select on kouture.%I to kouture_agent', t);
  end loop;
end $$;

-- Same function as before, plus the new team member.
create or replace function kouture.agent_file(p_agent_key text, p_kind text, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_id uuid;
  v_source text := p_data ->> 'sourceKey';
begin
  if v_owner is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_agent_key not in ('ceo', 'marketing_director', 'finance_manager', 'operations_manager',
                         'client_relations', 'inventory_manager', 'business_analyst',
                         'social_media_manager') then
    raise exception 'unknown agent %', p_agent_key using errcode = '22023';
  end if;
  if current_setting('role', true) = 'kouture_agent'
     and core.jwt_claim('agent_key') is distinct from p_agent_key then
    raise exception 'agents may only act as themselves' using errcode = '42501';
  end if;
  perform set_config('kouture.acting_agent', p_agent_key, true);

  if p_kind = 'task' then
    insert into kouture.agent_tasks (owner_id, agent_key, source_key, title, detail, severity, href)
    values (v_owner, p_agent_key, v_source, p_data ->> 'title', p_data ->> 'detail',
            coalesce(p_data ->> 'severity', 'attention'), p_data ->> 'href')
    on conflict (owner_id, source_key) do update
      set title = excluded.title,
          detail = excluded.detail,
          severity = excluded.severity,
          href = excluded.href,
          status = case when kouture.agent_tasks.status = 'dismissed' then 'dismissed' else 'open' end,
          resolved_at = case when kouture.agent_tasks.status = 'dismissed'
                             then kouture.agent_tasks.resolved_at end
      where (kouture.agent_tasks.title, kouture.agent_tasks.detail, kouture.agent_tasks.severity,
             kouture.agent_tasks.href, kouture.agent_tasks.status)
            is distinct from
            (excluded.title, excluded.detail, excluded.severity, excluded.href,
             case when kouture.agent_tasks.status = 'dismissed' then 'dismissed' else 'open' end)
    returning id into v_id;
    if v_id is null then
      select id into v_id from kouture.agent_tasks where owner_id = v_owner and source_key = v_source;
    end if;

  elsif p_kind = 'resolve' then
    update kouture.agent_tasks
       set status = 'done', resolved_at = now()
     where owner_id = v_owner and source_key = v_source and status = 'open'
           and agent_key = p_agent_key
    returning id into v_id;

  elsif p_kind = 'message' then
    insert into kouture.agent_messages (owner_id, agent_key, author, kind, body, thread)
    values (v_owner, p_agent_key, 'agent', coalesce(p_data ->> 'kind', 'note'), p_data ->> 'body',
            coalesce(p_data ->> 'thread', 'direct'))
    returning id into v_id;

  elsif p_kind = 'approval' then
    select id into v_id from core.approvals
     where owner_id = v_owner and payload ->> 'sourceKey' = v_source
     order by created_at desc limit 1;
    if v_id is null then
      insert into core.approvals (owner_id, domain, requested_by, action_type, title, summary, payload, risk)
      values (v_owner, 'kouture', p_agent_key, p_data ->> 'actionType', p_data ->> 'title',
              p_data ->> 'summary', coalesce(p_data -> 'payload', '{}'::jsonb) || jsonb_build_object('sourceKey', v_source),
              coalesce(p_data ->> 'risk', 'medium'))
      returning id into v_id;
    end if;

  else
    raise exception 'unknown kind %', p_kind using errcode = '22023';
  end if;

  perform set_config('kouture.acting_agent', '', true);
  return v_id;
end $$;
