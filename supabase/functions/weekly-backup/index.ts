// @ts-nocheck Deno (Supabase Edge Function) dosyası; uygulamanın tip kontrolüne girmez
// Haftalık yedek: her tabloyu JSON olarak okuyup sıkıştırır, gizli `backups` kovasına yazar.
// Yalnız veritabanındaki zamanlayıcı çağırır (x-backup-key; anahtar private.backup_config'te).
// Gövde {"scrub":true,"files":[…]} ise yedek alınmaz: silinen sohbet mesajları eski yedeklerden, dosyaları depodan çıkarılır.
// Gövde {"verify":"<klasör>","table":"<tablo>"} ise yedek alınmaz, var olan dosya açılıp sayılır.
import { createClient } from 'npm:@supabase/supabase-js@2';

const KEEP = 8;
const BUCKET = 'backups';
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Yalnız POST' }, 405);
  const url = Deno.env.get('SUPABASE_URL')!;
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const db = createClient(url, service, { auth: { persistSession: false } });

  const { data: allowed } = await db.rpc('backup_key_ok', { p_key: req.headers.get('x-backup-key') || '' });
  if (allowed !== true) return json({ error: 'Yetkisiz' }, 401);
  const body = await req.json().catch(() => ({}));
  const store = db.storage.from(BUCKET);

  const folders = async () => {
    const { data } = await store.list('', { limit: 1000 });
    return (data || []).map((d) => d.name).filter((n) => /^\d{4}-\d{2}-\d{2}_\d{4}$/.test(n)).sort();
  };
  const scrub = async (extra: string[] = []) => {
    const { data: info, error } = await db.rpc('chat_scrub_info');
    if (error) throw error;
    const gone = new Set(info.ids), out = { files: 0, rows: 0, errors: [] as string[] };
    const files = [...new Set([...extra.filter((f) => typeof f === 'string' && f.startsWith('chat/')), ...info.files])];
    for (let i = 0; i < files.length; i += 100) {
      const r = await db.storage.from('requests').remove(files.slice(i, i + 100));
      if (r.error) out.errors.push(r.error.message); else out.files += r.data.length;
    }
    for (const dir of await folders()) {
      const path = `${dir}/job_messages.json.gz`;
      const { data } = await store.download(path);
      if (!data) continue;
      const d = await new Response(data.stream().pipeThrough(new DecompressionStream('gzip'))).json();
      const rows = d.rows.filter((r) => !gone.has(r.id));
      if (rows.length === d.rows.length) continue;
      const gz = await new Response(new Blob([JSON.stringify({ ...d, count: rows.length, rows })]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
      const up = await store.upload(path, gz, { contentType: 'application/gzip', upsert: true });
      if (up.error) out.errors.push(up.error.message); else out.rows += d.rows.length - rows.length;
    }
    return out;
  };
  if (body.scrub) {
    try { const r = await scrub(Array.isArray(body.files) ? body.files : []); return json(r, r.errors.length ? 500 : 200); }
    catch (e) { return json({ error: String((e as Error)?.message || e) }, 500); }
  }

  if (body.verify) {
    const { data, error } = await store.download(`${body.verify}/${body.table}.json.gz`);
    if (error) return json({ error: error.message }, 404);
    const d = await new Response(data.stream().pipeThrough(new DecompressionStream('gzip'))).json();
    return json({ table: d.table, count: d.count, rows: d.rows.length });
  }

  // Klasör adı İstanbul saatiyle: 2026-12-27_0317
  const folder = new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 16).replace('T', '_').replace(':', '');
  const files: Record<string, number> = {};
  const errors: Record<string, string> = {};
  const { data: tables, error: listErr } = await db.rpc('backup_tables');
  if (listErr || !tables?.length) errors._liste = listErr?.message || 'Tablo listesi boş';

  for (const table of tables || []) {
    try {
      // Cevap çözülmeden doğrudan sıkıştırılır (bellek ve işlemci sınırı için)
      const res = await fetch(`${url}/rest/v1/rpc/backup_dump`, {
        method: 'POST',
        headers: { apikey: service, Authorization: `Bearer ${service}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_table: table }),
      });
      if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
      const gz = await new Response(res.body!.pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
      const { error } = await store.upload(`${folder}/${table}.json.gz`, gz, { contentType: 'application/gzip', upsert: true });
      if (error) throw error;
      files[table] = gz.byteLength;
    } catch (e) {
      errors[table] = String((e as Error)?.message || e).slice(0, 300);
    }
  }

  const ok = Object.keys(errors).length === 0;
  const removed: string[] = [];
  // Eski yedekler yalnız yenisi eksiksiz alındıysa silinir
  if (ok) {
    const old = (await folders()).slice(0, -KEEP);
    for (const dir of old) {
      const { data: list } = await store.list(dir, { limit: 1000 });
      const paths = (list || []).map((f) => `${dir}/${f.name}`);
      if (paths.length && !(await store.remove(paths)).error) removed.push(dir);
    }
  }
  const info = { tables: Object.keys(files).length, bytes: Object.values(files).reduce((a, b) => a + b, 0), files, errors, removed };
  await db.rpc('backup_finish', { p_folder: folder, p_ok: ok, p_info: info });
  // Silinen sohbet mesajları yedeklerde de kalmaz (silerken gidemediyse burada tamamlanır)
  await scrub().catch(() => undefined);
  return json({ ok, folder, ...info }, ok ? 200 : 500);
});
