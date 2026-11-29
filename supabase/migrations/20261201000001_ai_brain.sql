-- Kouture Life OS — the AI brain: a brand voice for the team, and a team room
-- where agents discuss a question together. The model itself runs in the app
-- server with the owner's API key; nothing here grants agents new powers.

-- Messages are either a direct chat with one agent or part of the team room.
alter table kouture.agent_messages
  add column thread text not null default 'direct' check (thread in ('direct', 'room'));
create index kouture_agent_messages_room on kouture.agent_messages (owner_id, thread, created_at);

-- How the salon sounds: the owner's own description and real examples.
create table kouture.brand_voice (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null default auth.uid() references core.profiles (id) on delete cascade,
  description text check (length(description) <= 1000),
  examples    text check (length(examples) <= 6000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (owner_id)
);
alter table kouture.brand_voice enable row level security;
create policy brand_voice_owner_only on kouture.brand_voice for all to authenticated, kouture_agent
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
grant select, insert, update, delete on kouture.brand_voice to authenticated;
grant select on kouture.brand_voice to kouture_agent;
create trigger brand_voice_audit after insert or update or delete on kouture.brand_voice
  for each row execute function core.audit_row_change();
create trigger brand_voice_updated_at before update on kouture.brand_voice
  for each row execute function core.set_updated_at();

-- Same function as before, plus the message thread.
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
                         'client_relations', 'inventory_manager', 'business_analyst') then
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
