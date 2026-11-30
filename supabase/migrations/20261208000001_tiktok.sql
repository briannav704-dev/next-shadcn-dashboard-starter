-- Kouture Life OS — TikTok. Its connection is stored like the others (sealed by
-- the app); account_id is TikTok's open_id for the connected account.

alter table kouture.social_tokens
  add column if not exists account_id text check (length(account_id) <= 100);
