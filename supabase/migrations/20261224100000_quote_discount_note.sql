-- Teklif, son verilenden fazla iskontoyla bilerek kaydedildiyse sebebi; kaydedeni ve zamanı sunucu yazar.
-- Durum akışına (status) dokunmaz. Sebep boşaltılınca kaydeden ve zaman da boşalır.
alter table public.quotes
  add column if not exists discount_note text,
  add column if not exists discount_note_by text,
  add column if not exists discount_note_at timestamptz;

create or replace function private.quote_discount_note_stamp() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  new.discount_note := nullif(btrim(new.discount_note), '');
  if new.discount_note is null then
    new.discount_note_by := null; new.discount_note_at := null;
  elsif tg_op = 'UPDATE' and new.discount_note is not distinct from old.discount_note then
    new.discount_note_by := old.discount_note_by; new.discount_note_at := old.discount_note_at;
  else
    new.discount_note_by := (select coalesce(nullif(p.full_name, ''), p.email) from public.profiles p where p.id = auth.uid());
    new.discount_note_at := now();
  end if;
  return new;
end $$;
revoke execute on function private.quote_discount_note_stamp() from public, anon;

create or replace trigger quotes_discount_note_stamp before insert or update on public.quotes
  for each row execute function private.quote_discount_note_stamp();
