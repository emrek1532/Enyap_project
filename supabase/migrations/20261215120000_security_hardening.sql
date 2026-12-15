-- Güvenlik sıkılaştırma (risk analizi 2026-12-15)
-- 1) Onaylanmamış (bekleyen/askıdaki) hesaplar SECURITY DEFINER işlevleri çağırıp veri değiştiremesin.
-- 2) Bildirim aboneliği silme işlevi dışarıya kapalı: yalnız Enyap'ın bildirim anahtarını bilen (Worker) çağırır.

-- Fiyat listesi öğrenme: yalnız aktif hesaplar
create or replace function public.supplier_learn(p_item bigint)
returns integer language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.is_active() then raise exception 'forbidden'; end if;
  return public.supplier_learn_core(p_item, false);
end $$;

create or replace function public.supplier_learn_all(p_item bigint)
returns integer language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.is_active() then raise exception 'forbidden'; end if;
  return public.supplier_learn_core(p_item, true);
end $$;

-- Yapay zekâ kullanım kaydı: yalnız aktif hesaplar yazar (bekleyen hesap tabloyu dolduramaz)
create or replace function public.log_ai_usage(p_endpoint text, p_model text, p_ok boolean, p_err text default null)
returns void language sql security definer set search_path to 'public' as $$
  insert into ai_usage (endpoint, model, ok, err)
  select left(p_endpoint, 60), left(p_model, 80), p_ok, left(p_err, 300)
  where public.is_active()
$$;

-- Yalnız veritabanı içinden (sahip yetkisiyle) çağrılanlar: uygulamaya kapalı
revoke execute on function public.supplier_refresh_brands() from public, anon, authenticated;
revoke execute on function public.supplier_match_audit(text) from public, anon, authenticated;

-- Bildirim aboneliği silme: eski (anahtarsız) sürüm dışarıya kapanır, yerine anahtarlı sürüm gelir.
-- p_key = VAPID özel anahtarının "d" değeri; Worker bunu veritabanının kendi gönderdiği istekten alır.
revoke execute on function public.drop_push_subscription(text) from public, anon, authenticated;

create or replace function public.drop_push_subscription(p_endpoint text, p_key text)
returns void language plpgsql security definer set search_path to '' as $$
begin
  if p_key is null or p_key is distinct from (select vapid_private_jwk->>'d' from public.push_config limit 1) then
    raise exception 'forbidden';
  end if;
  perform public.drop_push_subscription(p_endpoint);  -- eski işlev (yalnız sahibi çağırabilir)
end $$;

revoke execute on function public.drop_push_subscription(text, text) from public;
grant execute on function public.drop_push_subscription(text, text) to anon, authenticated;
