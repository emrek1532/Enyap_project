-- "📊 Bugün ekip" gün sonu bildirimi: yöneticiler dahil herkes; sayılar hareket kaydından (audit_log):
-- teklif, talep, satın alma, tahsilat, görev. Dokununca uygulamada Gün sonu raporu açılır (/?day-report=YYYY-MM-DD).
create or replace function public.send_daily_work_report() returns integer
language plpgsql security definer set search_path to '' as $$
declare
  p record; a record;
  d0 timestamptz := date_trunc('day', now() at time zone 'Europe/Istanbul') at time zone 'Europe/Istanbul';
  c_vis int; c_q int; c_req int; c_up int; c_proc int; c_po int; c_col int; c_done int;
  work text; line text; parts text[];
  lines text[] := '{}';
  n int := 0;
  dkey text := to_char(now() at time zone 'Europe/Istanbul', 'YYYY-MM-DD');
begin
  if extract(dow from now() at time zone 'Europe/Istanbul') = 0 then return 0; end if;
  for p in select pr.* from public.profiles pr where pr.status = 'active' order by pr.is_admin, pr.full_name loop
    select count(*) into c_vis from public.profile_visits where user_id = p.id and at >= d0;
    select count(distinct record_id) filter (where entity = 'quotes'),
           count(*) filter (where entity = 'quote_requests' and op = 'ekle'),
           count(*) filter (where entity = 'quote_requests' and op = 'degistir' and changes -> 'status' ->> 1 = 'yuklendi'),
           count(*) filter (where entity = 'quotes' and op = 'degistir' and changes ? 'processed_at' and changes -> 'processed_at' ->> 1 is not null),
           count(*) filter (where entity = 'purchase_orders' and op = 'ekle'),
           count(*) filter (where entity = 'collections' and op = 'ekle'),
           count(*) filter (where entity = 'notes' and op = 'degistir' and changes -> 'done' ->> 1 = 'true')
      into c_q, c_req, c_up, c_proc, c_po, c_col, c_done
      from public.audit_log where actor = p.id and at >= d0;
    -- Yönetici yalnız bugün bir şey yaptıysa satıra girer
    if p.is_admin and c_vis + c_q + c_req + c_po + c_col + c_done = 0 then continue; end if;
    parts := '{}';
    if c_q > 0 then parts := parts || (c_q || ' teklif'); end if;
    if c_req > 0 then parts := parts || (c_req || ' talep girdi'); end if;
    if c_up > 0 then parts := parts || (c_up || ' teklif yükledi'); end if;
    if c_proc > 0 then parts := parts || (c_proc || ' siparişe aldı'); end if;
    if c_po > 0 then parts := parts || (c_po || ' satın alma'); end if;
    if c_col > 0 then parts := parts || (c_col || ' tahsilat'); end if;
    if c_done > 0 then parts := parts || (c_done || ' görev bitirdi'); end if;
    work := case when p.is_admin then '' else private.pending_work(p.id) end;
    line := split_part(coalesce(nullif(p.full_name, ''), p.email), ' ', 1) || ': '
      || case when p.last_seen is null or p.last_seen < d0 then 'bugün hiç girmedi'
              else c_vis || ' giriş, son ' || to_char(p.last_seen at time zone 'Europe/Istanbul', 'HH24:MI') end
      || case when cardinality(parts) > 0 then ' · ' || array_to_string(parts, ', ') else '' end
      || case when work = '' then '' else ' · bekleyen: ' || work end;
    lines := lines || line;
  end loop;
  if cardinality(lines) = 0 then return 0; end if;
  for a in select pr.id from public.profiles pr where pr.status = 'active' and pr.is_admin loop
    begin
      perform private.push_to_user(a.id, '📊 Bugün ekip', array_to_string(lines, E'\n') || E'\nDokun: gün sonu raporu',
        '/?day-report=' || dkey, 'daily-work-report');
      n := n + 1;
    exception when others then null;
    end;
  end loop;
  return n;
end $$;
revoke execute on function public.send_daily_work_report() from anon, authenticated, public;
