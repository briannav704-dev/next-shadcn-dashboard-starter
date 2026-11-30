-- Kouture Life OS — weekly backups. The app writes a JSON copy of the owner's
-- data to this private bucket (one folder per owner); she can also download one
-- any time. Kept separate from post media so it can't be published by mistake.

do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('backups', 'backups', false, 52428800, array['application/json'])
    on conflict (id) do update
      set public = false,
          file_size_limit = excluded.file_size_limit,
          allowed_mime_types = excluded.allowed_mime_types;

    drop policy if exists backups_owner_read on storage.objects;
    drop policy if exists backups_owner_write on storage.objects;
    drop policy if exists backups_owner_delete on storage.objects;
    create policy backups_owner_read on storage.objects for select to authenticated
      using (bucket_id = 'backups' and (storage.foldername(name))[1] = auth.uid()::text);
    create policy backups_owner_write on storage.objects for insert to authenticated
      with check (bucket_id = 'backups' and (storage.foldername(name))[1] = auth.uid()::text);
    create policy backups_owner_delete on storage.objects for delete to authenticated
      using (bucket_id = 'backups' and (storage.foldername(name))[1] = auth.uid()::text);
  end if;
end $$;
