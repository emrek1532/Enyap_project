-- Aynı teklif için "Teklif kontrol edildi"nin ardından birkaç dakika içinde "Teklif onaylandı · işleme al" da geliyordu (çift bildirim).
-- 30 dk içinde gelirse onay bildirimi öncekinin yerine geçer: telefonda aynı tag, bildirim kutusunda aynı satır.
do $$
declare
  s text := pg_get_functiondef('private.quote_approved_notify()'::regprocedure);
  o text := $o$    perform private.push_to_user(p.id, '✅ Teklif onaylandı · işleme al',
      new.quote_number || ' nolu ' || new.customer_name || ' teklifi' || coalesce(' ' || who || ' tarafından', '') || ' onaylandı.',
      '/?open-quote=' || new.id, 'approved-' || new.id);$o$;
  r text := $r$    h := '✅ Teklif onaylandı · işleme al';
    b := new.quote_number || ' nolu ' || new.customer_name || ' teklifi' || coalesce(' ' || who || ' tarafından', '') || ' onaylandı.';
    t := null;
    -- Az önce giden "kontrol edildi" satırı onaya çevrilir; log_push aynı tag'i bulup yeni satır açmaz
    update public.notification_log l set title = h, body = b, at = now(), read_at = null, devices = 0
     where l.id = (select max(k.id) from public.notification_log k
                    where k.user_id = p.id and k.url = '/?open-quote=' || new.id and k.tag like 'req-check-%'
                      and k.title like '✅ Teklif kontrol edildi%' and k.at > now() - interval '30 minutes')
    returning l.tag into t;
    perform private.push_to_user(p.id, h, b, '/?open-quote=' || new.id, coalesce(t, 'approved-' || new.id));$r$;
begin
  if position(o in s) = 0 or position('  p record;' in s) = 0 then raise exception 'quote_approved_notify beklenen halde degil'; end if;
  execute replace(replace(s, o, r), '  p record;', E'  p record;\n  h text; b text; t text;');
end $$;
