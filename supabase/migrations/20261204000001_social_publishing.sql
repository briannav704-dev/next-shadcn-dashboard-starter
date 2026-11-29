-- Kouture Life OS — posting to Instagram. A planned post gets a photo or video
-- (kept in a private storage bucket, one folder per owner) and, once posted,
-- the link to the live post. Posting itself runs in the app server, only after
-- the owner taps Post or approves a team member's request.

alter table kouture.marketing_items
  add column if not exists media_path text
    check (media_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|mp4|mov)$'),
  add column if not exists media_kind text check (media_kind in ('image', 'video')),
  add column if not exists published_at timestamptz,
  add column if not exists post_url text check (post_url ~ '^https://');

-- Private bucket: Instagram fetches files through short-lived signed links.
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('social-media', 'social-media', false, 52428800,
            array['image/jpeg', 'video/mp4', 'video/quicktime'])
    on conflict (id) do update
      set public = false,
          file_size_limit = excluded.file_size_limit,
          allowed_mime_types = excluded.allowed_mime_types;

    drop policy if exists social_media_owner_read on storage.objects;
    drop policy if exists social_media_owner_write on storage.objects;
    drop policy if exists social_media_owner_update on storage.objects;
    drop policy if exists social_media_owner_delete on storage.objects;
    create policy social_media_owner_read on storage.objects for select to authenticated
      using (bucket_id = 'social-media' and (storage.foldername(name))[1] = auth.uid()::text);
    create policy social_media_owner_write on storage.objects for insert to authenticated
      with check (bucket_id = 'social-media' and (storage.foldername(name))[1] = auth.uid()::text);
    create policy social_media_owner_update on storage.objects for update to authenticated
      using (bucket_id = 'social-media' and (storage.foldername(name))[1] = auth.uid()::text);
    create policy social_media_owner_delete on storage.objects for delete to authenticated
      using (bucket_id = 'social-media' and (storage.foldername(name))[1] = auth.uid()::text);
  end if;
end $$;
