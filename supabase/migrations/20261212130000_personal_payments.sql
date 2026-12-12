-- Şahsi harcama borcuna yapılan ödemeler (kısmi ödeme: "1.974 TL'nin 1.000 TL'sini ödedim").
-- Kalan borç = şahsi harcamalar − (Ödendi işaretli kayıtlar + bu ödemeler). Silme yok: iptal işaretlenir.
create table if not exists public.personal_payments (
  id uuid primary key default gen_random_uuid(),
  date date not null default current_date,
  amount numeric(14,2) not null check (amount > 0),
  note text,
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz
);
create index if not exists personal_payments_date_idx on public.personal_payments (date desc);
alter table public.personal_payments enable row level security;

create policy personal_payments_select on public.personal_payments for select to authenticated
  using (public.can('expenses', 'view'));
create policy personal_payments_insert on public.personal_payments for insert to authenticated
  with check (public.can('expenses', 'edit') and created_by = auth.uid());
-- Yalnız iptal (cancelled_at) için güncelleme
create policy personal_payments_update on public.personal_payments for update to authenticated
  using (public.can('expenses', 'edit')) with check (public.can('expenses', 'edit'));

create or replace function private.personal_payment_stamp() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_by_name := (select coalesce(nullif(full_name, ''), email) from public.profiles where id = auth.uid());
  else
    -- tutar/tarih sonradan değişmez; yalnız iptal işareti
    new.date := old.date; new.amount := old.amount; new.created_by := old.created_by;
    new.created_by_name := old.created_by_name; new.created_at := old.created_at;
  end if;
  return new;
end $$;
create or replace trigger personal_payments_stamp before insert or update on public.personal_payments
  for each row execute function private.personal_payment_stamp();

grant select, insert, update on public.personal_payments to authenticated;
