-- Kouture Life OS — Instagram without a Facebook Page. Instagram Login gives a
-- token that lasts 60 days and is refreshed by the app, so it records expiry.

alter table kouture.social_tokens drop constraint if exists social_tokens_platform_check;
alter table kouture.social_tokens add constraint social_tokens_platform_check
  check (platform in ('meta', 'instagram', 'tiktok'));
alter table kouture.social_tokens add column if not exists expires_at timestamptz;
