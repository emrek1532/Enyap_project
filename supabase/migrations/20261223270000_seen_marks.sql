-- "Bakıldı" işaretleri kişi başına sunucuda: kırmızı nokta ve sayı bütün cihazlarda aynı (önce cihazda tutuluyordu).
-- item: talep kimliği, 'q:<teklif kimliği>' ya da 'baseline' (key = bu andan öncekiler bakılmış sayılır).
create table if not exists public.seen_marks (
  user_id uuid not null,
  item text not null,
  key text not null,
  seen_at timestamptz not null default now(),
  primary key (user_id, item)
);
create index if not exists seen_marks_user_at on public.seen_marks (user_id, seen_at);
alter table public.seen_marks enable row level security;
revoke all on public.seen_marks from anon, authenticated;
grant select on public.seen_marks to authenticated;
create policy seen_marks_own_read on public.seen_marks for select to authenticated
  using (user_id = (select auth.uid()) and (select public.is_active()));

-- Yazma yalnız buradan: kişi kendi işaretlerini yazar, saati sunucu verir
create or replace function public.mark_seen(p_marks jsonb) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if auth.uid() is null or not public.is_active() then raise exception 'Yetki yok'; end if;
  insert into public.seen_marks (user_id, item, key, seen_at)
  select auth.uid(), left(e.key, 80), left(e.value, 80), now()
    from (select * from jsonb_each_text(p_marks) limit 500) e
  on conflict (user_id, item) do update set key = excluded.key, seen_at = excluded.seen_at
    where public.seen_marks.key is distinct from excluded.key;
end $$;
revoke all on function public.mark_seen(jsonb) from public, anon;
grant execute on function public.mark_seen(jsonb) to authenticated;

-- Bugüne kadar teklifi yüklenmiş talepler herkes için bakılmış sayılır
insert into public.seen_marks (user_id, item, key)
select p.id, 'baseline', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') from public.profiles p
on conflict do nothing;
insert into public.seen_marks (user_id, item, key)
select p.id, r.id::text, 'teklif:' || coalesce(to_jsonb(r.checked_at) #>> '{}', '')
  from public.profiles p cross join public.quote_requests r
 where r.status = 'yuklendi' and r.deleted_at is null
on conflict do nothing;

-- Bir cihazda bakılan/okunan diğerlerinde de hemen sönsün, yeni bildirim zilde hemen görünsün
alter publication supabase_realtime add table public.seen_marks;
alter publication supabase_realtime add table public.notification_log;
