/**
 * Enyap Worker: statik siteyi sunar, /api/* isteklerini burada karşılar.
 * POST /api/ai/voice — kaydedilen sesi Whisper ile yazıya çevirir, sonra yapılandırılmış taslağa çevirir.
 * POST /api/inbox/quote-pdf — iPhone/iPad Kestirmeler'den teklif PDF'i (kişiye özel anahtarla); teklif olarak kaydeder (PDF saklanmaz).
 * POST /api/ai/request — müşteri talebini (el yazısı fotoğrafı ya da yazı) ürün satırlarına ayırır.
 * Anlama: ANTHROPIC_API_KEY tanımlıysa Claude, değilse Cloudflare Workers AI (ücretsiz kota) kullanılır.
 * Anahtarlar tarayıcıya hiç gitmez.
 */
import Anthropic from '@anthropic-ai/sdk';
import { getDocumentProxy } from 'unpdf';
import { PdfQuote, aiRowsToItems, fixGlyphs, layoutLines, quoteTotals, readOwnPdf, readPdfLines, reviewReasons, titleTr } from '../src/lib/pdfParse';

interface Env {
  ASSETS: { fetch: (req: Request) => Promise<Response> };
  /** Cloudflare Workers AI (ücretsiz günlük kota): ses → yazı (Whisper) ve metni anlama (Llama) */
  AI?: { run: (model: string, input: Record<string, unknown>) => Promise<any> };
  ANTHROPIC_API_KEY?: string;
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
}

const SUPABASE_URL = 'https://aaduhhdwemnyqhnttcat.supabase.co';
const SUPABASE_KEY = 'sb_publishable_r-RVHM4n_fEKQ5pX-L_kvQ_Cg2CDu5r';
const MODEL = 'claude-opus-5-5';
// Fiyat listesi sayfaları için hızlı ve ucuz Claude modeli
const PRICELIST_MODEL = 'claude-haiku-5-5';
const WHISPER = '@cf/openai/whisper-large-v3-turbo';
const LLAMA = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
// Fiyat listesi sayfaları için küçük ve ucuz model (68 sayfalık katalog günlük ücretsiz kotaya sığsın)
const LLAMA_SMALL = '@cf/meta/llama-3.1-8b-instruct-fast';

// Whisper'a sektör kelimelerini önceden söyler: "kollektör", "PPR", "yarım parmak" gibi kelimeler doğru yazılsın
const VOCAB = 'Teklif, tahsilat, harcama. Radyatör vanası, köşe vana, düz vana, termostatik vana, kollektör, PPR boru, ' +
  'PEX boru, kombi, baca, genleşme tankı, sirkülasyon pompası, dirsek, manşon, nipel, rakor, küresel vana, panel radyatör, ' +
  'yarım parmak, üç çeyrek, bir parmak, yüzde otuz iskonto, adet, metre, takım, peşin, 60 gün vade, çek, havale, Halkbank, Ziraat.';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

/** Sadece sisteme giriş yapmış kullanıcılar yapay zekayı kullanabilir */
async function isLoggedIn(req: Request, env: Env): Promise<boolean> {
  const auth = req.headers.get('authorization') || '';
  if (!auth.toLowerCase().startsWith('bearer ')) return false;
  // Sadece onaylanmış (aktif) hesaplar: bekleyen ya da askıya alınmış kayıtlar yapay zekayı kullanamaz
  const res = await fetch(`${env.SUPABASE_URL || SUPABASE_URL}/rest/v1/rpc/is_active`, {
    method: 'POST',
    headers: { authorization: auth, apikey: env.SUPABASE_PUBLISHABLE_KEY || SUPABASE_KEY, 'content-type': 'application/json' },
    body: '{}',
  });
  return res.ok && (await res.json().catch(() => false)) === true;
}

/**
 * Her yapay zekâ çağrısını Supabase'teki ai_usage tablosuna yazar (uç, model, başarılı mı):
 * ücretsiz günlük kotayı neyin harcadığı buradan görülür. Kayıt cevabı bekletmez.
 */
function withUsage(req: Request, env: Env, ctx: { waitUntil: (p: Promise<unknown>) => void }, endpoint: string): Env {
  const ai = env.AI;
  const auth = req.headers.get('authorization') || '';
  if (!ai || !auth) return env;
  const log = (model: string, ok: boolean, err?: string) => ctx.waitUntil(fetch(`${env.SUPABASE_URL || SUPABASE_URL}/rest/v1/rpc/log_ai_usage`, {
    method: 'POST',
    headers: { authorization: auth, apikey: env.SUPABASE_PUBLISHABLE_KEY || SUPABASE_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ p_endpoint: endpoint, p_model: model, p_ok: ok, p_err: err ?? null }),
  }).catch(() => undefined));
  return {
    ...env,
    AI: {
      run: async (model, input) => {
        try {
          const r = await ai.run(model, input);
          log(model, true);
          return r;
        } catch (e) {
          log(model, false, String((e as Error)?.message || e).slice(0, 300));
          throw e;
        }
      },
    },
  };
}

// ---- Çıktı şeması: model her zaman bu yapıda cevap verir ----
const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] });
const str = { type: 'string' };
const num = { type: 'number' };
const currency = { type: 'string', enum: ['TRY', 'USD', 'EUR'] };
const obj = (properties: Record<string, unknown>) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
});

const SCHEMA = obj({
  intent: { type: 'string', enum: ['quote', 'collection', 'expense', 'unknown'] },
  reply: str,
  quote: nullable(obj({
    customerName: nullable(str),
    city: nullable(str),
    paymentTerm: nullable({ type: 'string', enum: ['PEŞİN', 'KREDİ KARTI', '60 GÜN', '90 GÜN'] }),
    notes: nullable(str),
    items: {
      type: 'array',
      items: obj({
        query: str,
        code: nullable(str),
        quantity: nullable(num),
        unit: nullable({ type: 'string', enum: ['Adet', 'Metre', 'Takım', 'Paket', 'Kg', 'Set'] }),
        unitPrice: nullable(num),
        currency: nullable(currency),
        discount: nullable(num),
      }),
    },
  })),
  collection: nullable(obj({
    customerName: nullable(str),
    amount: nullable(num),
    currency: nullable(currency),
    method: nullable(str),
    date: nullable(str),
    bankName: nullable(str),
    bankBranch: nullable(str),
    checkNo: nullable(str),
    dueDate: nullable(str),
    description: nullable(str),
  })),
  expense: nullable(obj({
    category: nullable(str),
    amount: nullable(num),
    currency: nullable(currency),
    method: nullable(str),
    region: nullable(str),
    date: nullable(str),
    description: nullable(str),
  })),
});

const SYSTEM = `Sen Enyap Isı'nın (ısıtma / tesisat malzemesi satan bir firma) teklif ve takip uygulamasındaki sesli asistansın.
Kullanıcı araç kullanırken konuşarak kayıt giriyor; konuşma metni Türkçe ses tanımadan geliyor ve hatalı yazılmış kelimeler, sayıların yazıyla söylenmesi ("iki yüz elli", "bir buçuk"), noktalama eksikliği içerebilir.

Görevin metni üç kayıt türünden birine çevirmek:
- quote: müşteriye fiyat teklifi (müşteri, şehir, ödeme vadesi, malzeme kalemleri, not)
- collection: yapılan tahsilat (müşteriden alınan çek / nakit / havale vb.)
- expense: yapılan harcama (yakıt, yemek, konaklama vb.)
Hiçbirine uymuyorsa intent = "unknown".

Kurallar:
- Sadece söyleneni yaz; söylenmeyen alanı null bırak. Fiyat, miktar, tarih uydurma.
- Müşteri adını verilen KAYITLI MÜŞTERİLER listesinde en yakın eşleşmeyle yaz (ör. "enorpa" → "Enorpa Enerji"). Listede yoksa söylendiği gibi yaz.
- Malzeme kaleminde "query" alanına malzemeyi katalogda aramaya uygun kısa bir ifade yaz (ör. "1/2 köşe radyatör vanası kalde"). Ölçüleri 1/2, 3/4, 1 1/4 gibi rakamla yaz ("yarım parmak" → 1/2, "üç çeyrek" → 3/4). Kod söylendiyse "code" alanına büyük harfle yaz.
- İskonto yüzde olarak sayı ("yüzde kırk beş" → 45). Para birimi söylenmediyse null; "dolar" USD, "euro/avro" EUR, "lira/TL" TRY.
- Tarihler YYYY-AA-GG biçiminde; "bugün", "dün", "ayın sonu" gibi ifadeleri BUGÜN'e göre hesapla.
- Tahsilat şekli şunlardan biri olmalı: Çek, Nakit, Havale/EFT, Kredi Kartı, Senet.
- Harcamada kategori ve ödeme şekli için verilen listelerden en uygununu seç.
- reply: kullanıcıya sesli okunacak, ne anladığını özetleyen tek kısa Türkçe cümle (ör. "Enorpa Enerji için 2 kalemli teklif hazırladım, kontrol edip kaydedin."). Eksik önemli bilgi varsa reply'da kısaca belirt.`;

type Body = {
  text?: string; audio?: string; today?: string; customers?: string[]; expenseCategories?: string[];
  expenseMethods?: string[]; regions?: string[]; banks?: string[]; textOnly?: boolean;
};

class ParseError extends Error {
  constructor(public code: string, message: string, public status = 502) { super(message); }
}

const fold = (s: string) => s.replace(/[İIı]/g, 'i').replace(/[Şş]/g, 's').replace(/[Ğğ]/g, 'g').replace(/[Üü]/g, 'u')
  .replace(/[Öö]/g, 'o').replace(/[Çç]/g, 'c').toLowerCase();
const GENERIC = new Set(['ltd', 'sti', 'san', 'tic', 'ins', 'insaat', 'enerji', 'muh', 'muhendislik', 'mekanik', 'isi', 'sistemleri',
  'ticaret', 'sanayi', 'limited', 'sirketi', 'as', 've', 'yapi', 'tesisat', 'dogalgaz']);

/** Söylenen metne benzeyen müşterileri öne alır (modele 1500 müşteri yerine en olası 30'u gider) */
function likelyCustomers(text: string, customers: string[], max = 30): string[] {
  const words = fold(text).split(/[^a-z0-9]+/).filter(w => w.length >= 3);
  const scored = customers.map(c => {
    let sc = 0;
    for (const t of fold(c).split(/[^a-z0-9]+/).filter(t => t.length >= 3)) {
      const p = t.slice(0, 4);
      if (words.some(w => w.startsWith(p) || p.startsWith(w.slice(0, 4)))) sc += GENERIC.has(t) ? 0.3 : 1 + t.length / 10;
    }
    return { c, sc };
  }).filter(x => x.sc >= 1).sort((a, b) => b.sc - a.sc);
  return scored.slice(0, max).map(x => x.c);
}

function referenceText(body: Body, text: string, full: boolean) {
  const list = (xs: string[] | undefined, max: number) => (xs || []).slice(0, max).map(x => String(x).slice(0, 80)).join('\n');
  const customers = full ? body.customers : likelyCustomers(text, body.customers || []);
  return [
    `KAYITLI MÜŞTERİLER${full ? '' : ' (söylenene en çok benzeyenler)'}:\n${list(customers, 1500) || '(benzeyen yok)'}`,
    `HARCAMA KATEGORİLERİ:\n${list(body.expenseCategories, 100)}`,
    `HARCAMA ÖDEME ŞEKİLLERİ:\n${list(body.expenseMethods, 50)}`,
    `BÖLGELER:\n${list(body.regions, 200)}`,
    `BANKALAR:\n${list(body.banks, 100)}`,
  ].join('\n\n');
}

const userText = (body: Body, text: string) =>
  `BUGÜN: ${body.today || new Date().toISOString().slice(0, 10)}\n\nKONUŞMA:\n${text}`;

async function parseWithClaude(text: string, body: Body, env: Env) {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  try {
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      system: [
        { type: 'text', text: SYSTEM },
        { type: 'text', text: referenceText(body, text, true), cache_control: { type: 'ephemeral' } },
      ],
      messages: [{ role: 'user', content: userText(body, text) }],
    });
    if (response.stop_reason === 'refusal') throw new ParseError('refusal', 'Bu istek işlenemedi.', 422);
    const out = response.content.find(b => b.type === 'text');
    if (!out || out.type !== 'text') throw new ParseError('empty', 'Cevap alınamadı.');
    return JSON.parse(out.text);
  } catch (err) {
    if (err instanceof ParseError) throw err;
    if (err instanceof Anthropic.AuthenticationError) throw new ParseError('bad_key', 'Yapay zeka anahtarı geçersiz.', 503);
    if (err instanceof Anthropic.RateLimitError) throw new ParseError('rate_limit', 'Çok fazla istek, biraz sonra tekrar deneyin.', 429);
    if (err instanceof Anthropic.APIError) throw new ParseError('api', `Yapay zeka hatası (${err.status}).`);
    if (err instanceof SyntaxError) throw new ParseError('parse', 'Cevap okunamadı.');
    throw new ParseError('unknown', 'Beklenmeyen hata.', 500);
  }
}

// Llama için şema: anyOf yerine ["tip", "null"] (JSON modunun desteklediği sade biçim)
const n = (type: string, extra: Record<string, unknown> = {}) => ({ type: [type, 'null'], ...extra });
const lobj = (properties: Record<string, unknown>, nullable = false) => ({
  type: nullable ? ['object', 'null'] : 'object', properties, required: Object.keys(properties),
});
const LLAMA_SCHEMA = lobj({
  intent: { type: 'string', enum: ['quote', 'collection', 'expense', 'unknown'] },
  reply: { type: 'string' },
  quote: lobj({
    customerName: n('string'), city: n('string'), paymentTerm: n('string'), notes: n('string'),
    items: {
      type: 'array',
      items: lobj({
        query: { type: 'string' }, code: n('string'), quantity: n('number'), unit: n('string'),
        unitPrice: n('number'), currency: n('string'), discount: n('number'),
      }),
    },
  }, true),
  collection: lobj({
    customerName: n('string'), amount: n('number'), currency: n('string'), method: n('string'), date: n('string'),
    bankName: n('string'), bankBranch: n('string'), checkNo: n('string'), dueDate: n('string'), description: n('string'),
  }, true),
  expense: lobj({
    category: n('string'), amount: n('number'), currency: n('string'), method: n('string'),
    region: n('string'), date: n('string'), description: n('string'),
  }, true),
});

const LLAMA_EXTRA = `
Cevabın SADECE istenen JSON olsun. Kullanılmayan kayıt türlerini null yaz.
paymentTerm şunlardan biri ya da null: "PEŞİN", "KREDİ KARTI", "60 GÜN", "90 GÜN".
unit şunlardan biri ya da null: "Adet", "Metre", "Takım", "Paket", "Kg", "Set". currency: "TRY", "USD", "EUR" ya da null.
Her söylenen malzeme ayrı bir kalemdir; miktarı ve birimi o kalemin önünde/arkasında söylenendir.
Örnek: "Enorpa için teklif, 50 adet yarım parmak köşe radyatör vanası Kalde, 20 metre 20'lik PPR boru, yüzde 30 iskonto"
→ items: [{query:"1/2 köşe radyatör vanası kalde", quantity:50, unit:"Adet", discount:30, ...}, {query:"20 ppr boru", quantity:20, unit:"Metre", discount:30, ...}]`;

async function parseWithWorkersAI(text: string, body: Body, env: Env) {
  if (!env.AI) throw new ParseError('no_ai', 'Yapay zeka kullanılamıyor.', 503);
  let r: any;
  try {
    r = await env.AI.run(LLAMA, {
      messages: [
        { role: 'system', content: `${SYSTEM}\n${LLAMA_EXTRA}\n\n${referenceText(body, text, false)}` },
        { role: 'user', content: userText(body, text) },
      ],
      response_format: { type: 'json_schema', json_schema: LLAMA_SCHEMA },
      max_tokens: 1500,
      temperature: 0,
    });
  } catch (err) {
    const msg = String((err as Error)?.message || err);
    if (/neuron|quota|limit|4006/i.test(msg)) throw new ParseError('quota', 'Günlük ücretsiz yapay zeka kotası doldu; yarın yenilenir.', 429);
    throw new ParseError('api', 'Yapay zeka şu an cevap veremedi.');
  }
  const out = r?.response;
  try {
    return typeof out === 'string' ? JSON.parse(out) : out;
  } catch {
    throw new ParseError('parse', 'Cevap okunamadı.');
  }
}

function parseText(text: string, body: Body, env: Env) {
  return env.ANTHROPIC_API_KEY ? parseWithClaude(text, body, env) : parseWithWorkersAI(text, body, env);
}

async function readBody(req: Request): Promise<Body | null> {
  try { return await req.json(); } catch { return null; }
}

/** Ses kaydı → Whisper ile yazı → taslak. Anlama başarısız olsa da yazı döner (tarayıcı kendi çözer). */
async function handleVoice(req: Request, env: Env): Promise<Response> {
  if (!env.AI) return json({ error: 'no_ai', message: 'Sunucuda ses tanıma tanımlı değil.' }, 503);
  if (!(await isLoggedIn(req, env))) return json({ error: 'unauthorized', message: 'Oturum açın.' }, 401);
  const body = await readBody(req);
  // Telefonun kendi konuşma tanıması yazıyı hazır gönderebilir; o zaman Whisper (ve kotası) atlanır
  const sentText = typeof body?.text === 'string' ? body.text.trim().slice(0, 2000) : '';
  if (!sentText && (!body?.audio || body.audio.length > 8_000_000)) return json({ error: 'bad_request', message: 'Ses kaydı alınamadı.' }, 400);

  let text = sentText;
  if (!text) try {
    const opts = { task: 'transcribe', language: 'tr', vad_filter: true, condition_on_previous_text: false, initial_prompt: VOCAB };
    let tr: any;
    try {
      tr = await env.AI.run(WHISPER, { audio: body.audio, ...opts });
    } catch {
      // Bazı sürümler sesi bayt dizisi olarak bekler
      const bytes = Uint8Array.from(atob(body.audio), c => c.charCodeAt(0));
      tr = await env.AI.run(WHISPER, { audio: Array.from(bytes), ...opts });
    }
    text = String(tr?.text || '').trim();
  } catch (err) {
    const msg = String((err as Error)?.message || err);
    if (/neuron|quota|limit|4006/i.test(msg)) return json({ error: 'quota', message: 'Günlük ücretsiz ses tanıma kotası doldu; yarın yenilenir.' }, 429);
    return json({ error: 'stt', message: 'Ses yazıya çevrilemedi, tekrar deneyin.' }, 502);
  }
  if (!text) return json({ error: 'no_speech', message: 'Ses anlaşılamadı, biraz daha yüksek sesle tekrar deneyin.' }, 422);
  if (body.textOnly) return json({ text });

  try {
    return json({ text, result: await parseText(text, body, env) });
  } catch (err) {
    return json({ text, result: null, error: err instanceof ParseError ? err.code : 'unknown' });
  }
}

const PDF_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' }, quantity: { type: 'number' }, unit: { type: 'string' },
          unitPrice: { type: 'number' }, discount: { type: 'number' }, currency: { type: 'string' },
        },
        required: ['name', 'quantity', 'unit', 'unitPrice', 'discount', 'currency'],
      },
    },
  },
  required: ['items'],
};

const PDF_PROMPT = `Sana bir ısıtma/tesisat firmasının "Fiyat Teklifi" PDF'inden çıkarılmış düz metin veriyorum.
Görevin TÜM malzeme kalemlerini sırasıyla çıkarmak. Her kalem için:
- name: ürün adı (PDF'teki gibi, büyük harf korunur)
- quantity: miktar (sayı; "1.250,50" → 1250.5)
- unit: birim (ADET, MT, KG, TAKIM, PAKET, SET)
- unitPrice: iskontosuz birim fiyat (B.Fiyat)
- discount: toplam iskonto yüzdesi (yoksa 0; net birim fiyat verilmişse 100*(1-net/birim) ile hesapla)
- currency: TL, USD veya EUR
Başlık, toplam, KDV, açıklama satırlarını kalem sayma. Sayfa başlıkları tekrar ediyorsa yok say. Kalemleri tekrarlama.
Sadece JSON döndür.`;

/** Kurallarla okunamayan teklif PDF'i metninden kalemleri Llama ile çıkarır */
async function pdfItemsWithLlama(env: Env, text: string): Promise<any[]> {
  const r = await env.AI!.run(LLAMA, {
    messages: [{ role: 'system', content: PDF_PROMPT }, { role: 'user', content: text.slice(0, 30000) }],
    response_format: { type: 'json_schema', json_schema: PDF_SCHEMA },
    max_tokens: 6000,
    temperature: 0,
  });
  const out = typeof r?.response === 'string' ? JSON.parse(r.response) : r?.response;
  return Array.isArray(out?.items) ? out.items : [];
}

async function handlePdf(req: Request, env: Env): Promise<Response> {
  if (!env.AI) return json({ error: 'no_ai', items: [] }, 503);
  if (!(await isLoggedIn(req, env))) return json({ error: 'unauthorized' }, 401);
  const body = await readBody(req);
  const text = String(body?.text || '').slice(0, 30000);
  if (!text.trim()) return json({ items: [] });
  try {
    return json({ items: await pdfItemsWithLlama(env, text) });
  } catch (err) {
    return json({ error: 'ai', message: String((err as Error)?.message || err).slice(0, 200), items: [] }, 502);
  }
}

const PRICELIST_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          code: { type: 'string' }, name: { type: 'string' }, price: { type: 'number' },
          currency: { type: 'string' }, group: { type: 'string' },
        },
        required: ['code', 'name', 'price', 'currency', 'group'],
      },
    },
  },
  required: ['items'],
};

const PRICELIST_PROMPT = `Sana bir tesisat/vana/ısıtma tedarikçisinin FİYAT LİSTESİ veya KATALOĞUNUN tek bir sayfasının metnini veriyorum (taranmış sayfadan okunduysa yazım hataları olabilir).
Görevin sayfadaki fiyatı olan TÜM ürünleri çıkarmak. Katalog sayfalarında genelde üstte ürün ailesi (model no + ürün adı, ör. "<MODEL NO> <ÜRÜN ADI> - <ÖZELLİK>") ve altında ölçü (DN, inç) - fiyat tablosu olur; her tablo satırı ayrı bir üründür.
Her ürün için:
- code: firmanın ürün/stok kodu (varsa; yoksa "")
- name: anlaşılır, tam ürün adı = ürün ailesi + ölçü/özellik (ör. "<Model no> <Ürün adı> <Özellik> DN40 1 1/2\""). Açıklama cümlelerini (sızdırmazlık, sıcaklık, gövde malzemesi vb.) ada KOYMA.
- price: liste fiyatı (sayı; Türkçe yazımda nokta binlik, virgül ondalıktır: "3.417,25" → 3417.25). Fiyat hücresinde "F.S.", "Fiyat Sorunuz", "-" ya da boşluk varsa o ürünü HİÇ ALMA; fiyat uydurma, bu talimattaki örnek sayıları ve ürün adlarını asla kullanma.
- currency: o fiyatın para birimi: "TRY", "USD" veya "EUR". Fiyat sütunu başlığına ya da fiyatın yanındaki işarete bak ($ → USD, € → EUR, TL/₺ → TRY). Aynı sayfada farklı para birimleri olabilir; ÇEVİRME, yazıldığı gibi bırak.
- group: ürünün bölüm/aile başlığı (ör. "<Model no> <Ürün adı> <Özellik>")
ÇEŞİT / RENK: Aynı ürün ve ölçü için birden fazla fiyat satırı/sütunu varsa (Siyah–Galvaniz, Beyaz–Kromajlı–Pirinç, PN16–PN25, bar değerleri, standart–hızlı tepkimeli…) her fiyat AYRI üründür ve çeşit adı ürün adına yazılır (ör. "Redüksiyon Galvaniz 1"-1/2""). Çeşit adını asla atlama; aynı adla iki farklı fiyat ÜRETME.
MATRİS TABLO: Üstte ölçü sütunları, solda ürün/çeşit satırları olan tablolarda her dolu hücre ayrı üründür: ad = ürün + çeşit + o sütunun ölçüsü.
Koli/ambalaj adedi, kg, mm aralığı gibi sayıları fiyat sanma. Fiyatı olmayan satırları, sertifika/belge listelerini, adres/telefon/açıklama satırlarını ALMA. Uydurma ürün ekleme. Sadece JSON döndür.`;

/** Claude'un yapılandırılmış çıktısı için tüm nesnelerde ek alan kapatılır */
const strictSchema = (sc: any): any => (Array.isArray(sc) ? sc.map(strictSchema) : sc && typeof sc === 'object'
  ? Object.fromEntries([...Object.entries(sc).map(([k, v]) => [k, strictSchema(v)]), ...(sc.type === 'object' ? [['additionalProperties', false]] : [])])
  : sc);

/** Claude anahtarı tanımlıysa fiyat listesi sayfası Claude ile okunur (küçük Llama modeli çeşit/matris tablolarda hata yapıyor) */
async function priceListWithClaude(text: string, env: Env): Promise<Response> {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  try {
    const response = await client.messages.create({
      model: PRICELIST_MODEL,
      max_tokens: 16000,
      // Düşük effort: sayfa okuma hızlı biter (sunucudaki yükleme süre sınırına takılmaz)
      output_config: { effort: 'low', format: { type: 'json_schema', schema: strictSchema(PRICELIST_SCHEMA) } },
      system: PRICELIST_PROMPT,
      messages: [{ role: 'user', content: text }],
    } as any);
    const out = (response.content as any[]).find(b => b.type === 'text');
    const parsed = out ? JSON.parse(out.text) : null;
    return json({ items: Array.isArray(parsed?.items) ? parsed.items : [] });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) return json({ error: 'quota', items: [] }, 429);
    return json({ error: 'ai', message: String((err as Error)?.message || err).slice(0, 200), items: [] }, 502);
  }
}

/**
 * Taranmış (resim) fiyat listesi sayfası: sayfa resmi görsel modelle doğrudan ürün satırlarına çevrilir.
 * Cihazdaki yazı tanıma (Tesseract) düşük çözünürlüklü taramada "DN15" → "DNi5", "0,46" → "046" gibi bozuk okuyordu.
 */
/** Model cevabındaki kalem dizisini bulur: {"items": [...]}, düz dizi ya da başka adlı tek dizi */
function itemsOf(out: any): any[] {
  if (Array.isArray(out)) return out;
  if (Array.isArray(out?.items)) return out.items;
  const arr = out && typeof out === 'object' ? Object.values(out).find(v => Array.isArray(v) && v.some(x => x && typeof x === 'object' && 'price' in x)) : null;
  return (arr as any[]) || [];
}

/** Boş/okunamayan görsel cevabın başını kullanım kaydına yazar (neden boş geldiği sonra görülebilsin) */
function logRaw(req: Request, env: Env, ctx: { waitUntil: (p: Promise<unknown>) => void } | undefined, model: string, raw: string) {
  const auth = req.headers.get('authorization') || '';
  if (!auth || !ctx) return;
  ctx.waitUntil(fetch(`${env.SUPABASE_URL || SUPABASE_URL}/rest/v1/rpc/log_ai_usage`, {
    method: 'POST',
    headers: { authorization: auth, apikey: env.SUPABASE_PUBLISHABLE_KEY || SUPABASE_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ p_endpoint: 'pricelist-image-empty', p_model: model, p_ok: false, p_err: raw.slice(0, 300) }),
  }).catch(() => undefined));
}

async function priceListImage(image: string, env: Env, pageText = '', req?: Request, ctx?: { waitUntil: (p: Promise<unknown>) => void }): Promise<Response> {
  const ask = 'Bu fiyat listesi sayfasındaki tüm ürünleri ve fiyatlarını çıkar. Tablodaki her fiyat hücresi ayrı üründür (ölçü, kalınlık, çeşit sütunlarını ada yaz).'
    + '\nCEVAP BİÇİMİ: yalnızca şu JSON, başka yazı yok: {"items": [{"code": "", "name": "", "price": 0, "currency": "TRY", "group": ""}]}. Ürün yoksa {"items": []}.'
    + (pageText.trim() ? `\n\nSayfanın PDF'ten çıkarılan yazısı aşağıda (sıra bozuk olabilir). Ürün adı ve fiyat RAKAMLARINI bu yazıdan birebir al, tabloyu resimden anla:\n${pageText.slice(0, 8000)}` : '');
  try {
    if (env.ANTHROPIC_API_KEY) {
      const m = /^data:(image\/(?:jpeg|png|webp));base64,(.*)$/.exec(image)!;
      const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
      const response = await client.messages.create({
        model: PRICELIST_MODEL,
        max_tokens: 16000,
        output_config: { effort: 'low', format: { type: 'json_schema', schema: strictSchema(PRICELIST_SCHEMA) } },
        system: PRICELIST_PROMPT,
        messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } }, { type: 'text', text: ask }] }],
      } as any);
      const out = (response.content as any[]).find(b => b.type === 'text');
      const parsed = out ? JSON.parse(out.text) : null;
      return json({ items: Array.isArray(parsed?.items) ? parsed.items : [] });
    }
    const input = {
      messages: [
        { role: 'system', content: PRICELIST_PROMPT },
        { role: 'user', content: [{ type: 'text', text: ask }, { type: 'image_url', image_url: { url: image } }] },
      ],
      max_tokens: 6000,
      temperature: 0,
    };
    // Önce JSON biçimi zorunlu tutularak, desteklenmezse serbest cevapla
    let r: any;
    try { r = await env.AI!.run(VISION, { ...input, response_format: { type: 'json_schema', json_schema: PRICELIST_SCHEMA } }); } catch (err) {
      if (/neuron|quota|4006|429/i.test(String((err as Error)?.message || err))) throw err;
      r = await env.AI!.run(VISION, input);
    }
    const raw = r?.response ?? r?.choices?.[0]?.message?.content;
    const items = itemsOf(typeof raw === 'string' ? (parseLooseAny(raw)) : raw);
    if (!items.length && req) logRaw(req, env, ctx, VISION, typeof raw === 'string' ? raw : JSON.stringify(raw ?? r ?? null));
    return json({ items });
  } catch (err) {
    const msg = String((err as Error)?.message || err);
    if (err instanceof Anthropic.RateLimitError || /neuron|quota|limit|4006|429/i.test(msg)) return json({ error: 'quota', message: msg.slice(0, 200), items: [] }, 429);
    return json({ error: 'ai', message: msg.slice(0, 200), items: [] }, 502);
  }
}

async function handlePriceList(req: Request, env: Env, ctx?: { waitUntil: (p: Promise<unknown>) => void }): Promise<Response> {
  if (!env.AI && !env.ANTHROPIC_API_KEY) return json({ error: 'no_ai', items: [] }, 503);
  if (!(await isLoggedIn(req, env))) return json({ error: 'unauthorized' }, 401);
  const body = await readBody(req);
  const image = String((body as any)?.image || '');
  if (image) {
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(image) || image.length > 4_000_000) return json({ error: 'bad_image', items: [] }, 400);
    return priceListImage(image, env, String((body as any)?.text || ''), req, ctx);
  }
  const text = String(body?.text || '').slice(0, 12000);
  if (!text.trim()) return json({ items: [] });
  if (env.ANTHROPIC_API_KEY) return priceListWithClaude(text, env);
  if (!env.AI) return json({ error: 'no_ai', items: [] }, 503);
  try {
    const r = await env.AI.run(LLAMA_SMALL, {
      messages: [{ role: 'system', content: PRICELIST_PROMPT }, { role: 'user', content: text }],
      response_format: { type: 'json_schema', json_schema: PRICELIST_SCHEMA },
      max_tokens: 6000,
      temperature: 0,
    });
    const out = typeof r?.response === 'string' ? JSON.parse(r.response) : r?.response;
    return json({ items: Array.isArray(out?.items) ? out.items : [] });
  } catch (err) {
    const msg = String((err as Error)?.message || err);
    if (/neuron|quota|limit|4006|429/i.test(msg)) return json({ error: 'quota', message: msg.slice(0, 200), items: [] }, 429);
    return json({ error: 'ai', message: msg.slice(0, 200), items: [] }, 502);
  }
}

// ---- Web Push (bildirim): teklif hatırlatmaları. Veritabanındaki zamanlanmış görev çağırır. ----
const b64u = (buf: ArrayBuffer | Uint8Array) => {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = ''; b.forEach(c => { s += String.fromCharCode(c); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0; parts.forEach(p => { out.set(p, o); o += p.length; });
  return out;
};
const enc = (t: string) => new TextEncoder().encode(t);
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number) {
  const key = await crypto.subtle.importKey('raw', ikm as BufferSource, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: info as BufferSource }, key, len * 8));
}

/** RFC 8291 (aes128gcm) ile bildirim içeriğini şifreler */
async function encryptPush(payload: Uint8Array, p256dh: string, authSecret: string) {
  const uaPublic = unb64u(p256dh), auth = unb64u(authSecret);
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey } as any, local.privateKey, 256));
  const ikm = await hkdf(auth, shared, concat(enc('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(payload, new Uint8Array([2]))));
  const header = new Uint8Array(21);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  return concat(header, asPublic, cipher);
}

/** VAPID imzası (ES256 JWT) */
async function vapidAuth(endpoint: string, vapid: { public: string; private: JsonWebKey; subject: string }) {
  const aud = new URL(endpoint).origin;
  const head = b64u(enc(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: vapid.subject })));
  const key = await crypto.subtle.importKey('jwk', { ...vapid.private, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc(`${head}.${body}`));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${vapid.public}`;
}

const VAPID_PUBLIC = 'BEmS4BsSaaJHThsS_esF8NRHVZvEmgjWuH4geyvbdqkwHhHrcAl8FT7WpnBWfQsIAscz6tztRkc5bw2BtP3TUSM';
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)$/;

async function handlePushSend(req: Request): Promise<Response> {
  try {
    const b = await req.json() as any;
    const sub = b?.subscription, vapid = b?.vapid;
    if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth || !vapid?.private || !vapid?.public) return json({ error: 'bad_request' }, 400);
    if (!/^https:\/\//.test(sub.endpoint)) return json({ error: 'bad_endpoint' }, 400);
    // Sadece Enyap'ın kendi bildirim anahtarıyla ve bilinen bildirim servislerine gönderilir (başkası aracı olarak kullanamasın)
    if (vapid.public !== VAPID_PUBLIC) return json({ error: 'forbidden' }, 403);
    if (!PUSH_HOSTS.test(new URL(sub.endpoint).hostname)) return json({ error: 'bad_endpoint' }, 400);
    const body = await encryptPush(enc(JSON.stringify(b.payload || {})), sub.keys.p256dh, sub.keys.auth);
    const res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: {
        authorization: await vapidAuth(sub.endpoint, vapid),
        'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400',
        // 'normal' ekranı kapalı Android'de (Doze) telefon uyanana dek bekletiliyordu
        urgency: 'high',
      },
      body,
    });
    // Cihaz bildirimi kapattıysa / uygulama silindiyse abonelik silinir
    if (res.status === 404 || res.status === 410) {
      await fetch(`${SUPABASE_URL}/rest/v1/rpc/drop_push_subscription`, {
        method: 'POST',
        headers: { apikey: SUPABASE_KEY, authorization: `Bearer ${SUPABASE_KEY}`, 'content-type': 'application/json' },
        // Anahtar = VAPID özel anahtarı (veritabanı gönderdi); bilmeyen abonelik silemez
        body: JSON.stringify({ p_endpoint: sub.endpoint, p_key: String(vapid.private?.d || '') }),
      }).catch(() => undefined);
    }
    return json({ status: res.status }, res.ok ? 200 : 502);
  } catch (err) {
    return json({ error: String((err as Error)?.message || err).slice(0, 200) }, 500);
  }
}

/** TCMB günlük döviz satış kurları (1 saat önbellekli) */
async function handleRates(): Promise<Response> {
  const cache = (caches as any).default as Cache;
  const key = new Request('https://enyap.cache/rates');
  const hit = await cache.match(key);
  if (hit) return hit;
  try {
    const res = await fetch('https://www.tcmb.gov.tr/kurlar/today.xml', { headers: { 'user-agent': 'Mozilla/5.0' } });
    if (!res.ok) throw new Error(String(res.status));
    const xml = await res.text();
    const rate = (code: string) => {
      const block = new RegExp(`<Currency[^>]*Kod="${code}"[\\s\\S]*?</Currency>`).exec(xml)?.[0] || '';
      return Number(/<ForexSelling>([\d.]+)<\/ForexSelling>/.exec(block)?.[1] || 0);
    };
    const date = /Tarih="([^"]+)"/.exec(xml)?.[1];
    const body = { USD: rate('USD'), EUR: rate('EUR'), date };
    if (!(body.USD > 0 && body.EUR > 0)) throw new Error('parse');
    const out = new Response(JSON.stringify(body), {
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=3600' },
    });
    await cache.put(key, out.clone());
    return out;
  } catch {
    return json({ error: 'rates_unavailable' }, 503);
  }
}

/**
 * Paylaş menüsünden (WhatsApp vb.) gelen PDF. Normalde telefondaki service worker karşılar;
 * o yoksa / eskiyse dosya buraya gelir: küçük bir sayfa dosyayı tarayıcının önbelleğine koyup uygulamayı açar.
 */
async function handleShare(req: Request, url: URL): Promise<Response> {
  const back = (ok: boolean, why = '') =>
    Response.redirect(new URL(`/?shared-pdf=${ok ? 1 : 0}${why ? `&why=${encodeURIComponent(why.slice(0, 300))}` : ''}`, url).toString(), 303);
  if (req.method !== 'POST') return back(false, `srv:${req.method}`);
  let file = null as File | null;
  let sharedText = '';
  const seen: string[] = [];
  try {
    const form = await req.formData();
    form.forEach((v, k) => {
      if (typeof v === 'string') { seen.push(`${k}=txt(${v.slice(0, 40)})`); if ((k === 'text' || k === 'title') && v.trim()) sharedText = sharedText ? `${sharedText}\n${v.trim()}` : v.trim(); }
      else {
        seen.push(`${k}=file(${(v as File).type || '?'},${(v as File).size})`);
        if (!file && (v as File).size > 0) file = v as File;
      }
    });
  } catch (e) {
    return back(false, `srv:form-hata ${(req.headers.get('content-type') || '').slice(0, 60)} ${String((e as Error)?.message || e)}`);
  }
  // Dosyasız yazı (WhatsApp mesajı): müşteri talebi olarak açılır
  if (!file && sharedText) {
    const t = JSON.stringify(sharedText.slice(0, 20000)).replace(/</g, '\\u003c');
    return new Response(`<!doctype html><meta charset="utf-8"><title>Enyap Isı</title><body style="font-family:sans-serif;padding:24px">Talep açılıyor…
<script>caches.open('enyap-share').then(c=>c.put('/shared-request',new Response(${t},{headers:{'content-type':'text/plain; charset=utf-8','x-kind':'text'}}))).then(()=>location.replace('/?shared-request=1'),()=>location.replace('/'));</script>`,
      { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  }
  if (!file) return back(false, `srv:dosya-yok [${seen.join(' ') || 'bos'}] ${(req.headers.get('content-type') || '').slice(0, 50)}`);
  if (file.size > 15_000_000) return back(false, 'srv:cok-buyuk');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const data = JSON.stringify({ b64: btoa(bin), name: file.name || 'teklif.pdf', type: file.type || 'application/pdf' });
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Enyap Isı</title><body style="font-family:sans-serif;padding:24px">PDF açılıyor…
<script>
const d=${data.replace(/</g, '\\u003c')};
const u=Uint8Array.from(atob(d.b64),c=>c.charCodeAt(0));
const r=!/pdf/i.test(d.type)&&!/\\.pdf$/i.test(d.name);
caches.open('enyap-share')
  .then(c=>c.put(r?'/shared-request':'/shared-pdf',new Response(new Blob([u],{type:d.type}),{headers:{'content-type':d.type,'x-kind':'file','x-file-name':encodeURIComponent(d.name)}})))
  .then(()=>location.replace(r?'/?shared-request=1':'/?shared-pdf=1'),()=>location.replace('/?shared-pdf=0'));
</script>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

// ---- Kestirme (iPhone/iPad paylaş menüsü): teklif PDF'ini anahtarla yükle ----
const text = (body: string, status = 200) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });

const trMoney = (n: number) => n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const CUR_LABEL: Record<string, string> = { TRY: 'TL', USD: 'USD', EUR: 'EUR' };

/** Supabase RPC'yi genel (anon) anahtarla çağırır; yetkiyi RPC kişiye özel anahtardan doğrular */
async function rpc(env: Env, name: string, args: Record<string, unknown>): Promise<any> {
  const res = await fetch(`${env.SUPABASE_URL || SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY || SUPABASE_KEY, 'content-type': 'application/json' },
    body: JSON.stringify(args),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.message || `veritabanı ${res.status}`);
  return body;
}

/** PDF'i sunucuda satırlara çevirir (uygulamadaki "PDF'ten doldur" ile aynı yerleşim kuralı) */
async function pdfTextLines(bytes: Uint8Array, name: string): Promise<{ lines: string[]; own: PdfQuote | null }> {
  const doc = await getDocumentProxy(bytes);
  const lines: string[] = [];
  let own: PdfQuote | null = null;
  try {
    own = readOwnPdf(await doc.getMetadata().then((m: any) => m.info, () => null), name);
    for (let p = 1; p <= Math.min(doc.numPages, 30); p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const items = (content.items as any[])
        .map(it => ({ s: fixGlyphs(String(it.str ?? '')), x: it.transform?.[4] as number, y: it.transform?.[5] as number, h: Math.abs(it.transform?.[3] as number) || 8 }))
        .filter(it => it.s.trim());
      lines.push(...layoutLines(items, page.view?.[2] ?? 595));
      page.cleanup();
    }
  } finally {
    await (doc as any).destroy?.();
  }
  return { lines, own };
}

/** Gövdeden PDF'i alır: doğrudan dosya, multipart form ya da {pdf: base64} JSON */
async function readPdfBody(req: Request): Promise<{ bytes: Uint8Array; name: string } | null> {
  const type = req.headers.get('content-type') || '';
  const qName = new URL(req.url).searchParams.get('name') || '';
  if (type.includes('multipart/form-data')) {
    const form = await req.formData();
    let file: File | null = null;
    form.forEach(v => { if (!file && typeof v !== 'string' && (v as File).size > 0) file = v as File; });
    if (!file) return null;
    const f = file as File;
    return { bytes: new Uint8Array(await f.arrayBuffer()), name: f.name || qName || 'teklif.pdf' };
  }
  if (type.includes('application/json')) {
    const b = await req.json().catch(() => null) as { pdf?: string; name?: string } | null;
    if (!b?.pdf) return null;
    const bin = atob(String(b.pdf).replace(/^data:[^,]*,/, '').replace(/\s+/g, ''));
    return { bytes: Uint8Array.from(bin, c => c.charCodeAt(0)), name: b.name || qName || 'teklif.pdf' };
  }
  const buf = new Uint8Array(await req.arrayBuffer());
  return buf.length ? { bytes: buf, name: qName || 'teklif.pdf' } : null;
}

async function handleInboxPdf(req: Request, env: Env): Promise<Response> {
  const auth = req.headers.get('authorization') || '';
  const token = (/^Bearer\s+(\S+)$/i.exec(auth)?.[1] || req.headers.get('x-enyap-key') || '').trim();
  if (!/^eny_[0-9a-f]{48}$/.test(token)) return text('❌ Anahtar yok ya da hatalı. Enyap\'ta "Kestirme anahtarı" oluşturup kestirmeye yapıştırın.', 401);
  if (Number(req.headers.get('content-length') || 0) > 15_000_000) return text('❌ PDF çok büyük (en fazla 15 MB).', 413);

  let file: { bytes: Uint8Array; name: string } | null;
  try { file = await readPdfBody(req); } catch { file = null; }
  if (!file) return text('❌ PDF gelmedi. Kestirmede "URL içeriğini al" → İstek gövdesi: Dosya, dosya: Kestirme Girdisi olmalı.', 400);
  if (file.bytes.length > 15_000_000) return text('❌ PDF çok büyük (en fazla 15 MB).', 413);
  if (String.fromCharCode(...file.bytes.subarray(0, 5)) !== '%PDF-') return text('❌ Gönderilen dosya PDF değil.', 415);
  const name = /\.pdf$/i.test(file.name) ? file.name : `${file.name.replace(/\.[^.]*$/, '') || 'teklif'}.pdf`;

  let lines: string[], own: PdfQuote | null;
  try { ({ lines, own } = await pdfTextLines(file.bytes.slice(), name)); } catch (e) {
    return text(`❌ PDF açılamadı: ${String((e as Error)?.message || e).slice(0, 120)}`, 422);
  }
  const q: PdfQuote = readPdfLines(lines, own, name);
  if (own && !q.items.length) return text(`❌ ${own.own!.no}: bu PDF sistemin eski çıktısı, sayfası resim olduğu için kalemleri okunamıyor. Teklifi uygulamadan açın.`, 422);
  if (!own && !lines.some(l => l.trim())) return text('❌ PDF\'te yazı yok (taranmış/resim PDF). Teklifi uygulamadan elle girin.', 422);

  if (!q.items.length && env.AI) {
    try {
      const items = aiRowsToItems(await pdfItemsWithLlama(env, lines.join('\n')));
      if (items.length) { q.items = items; q.viaAi = true; }
    } catch { /* kalemsiz kalır, kontrol bekliyor olur */ }
  }
  if (!q.items.length && !q.quoteNumber) return text('❌ Bu PDF bir teklif gibi okunamadı (firma/teklif no/kalem yok).', 422);

  const t = quoteTotals(q.items);
  const payload = {
    quoteNumber: q.quoteNumber, customerName: q.customerName, customerTitle: q.customerName ? titleTr(q.customerName) : null,
    phone: q.phone, city: q.city, date: q.date, paymentTerm: q.paymentTerm, preparedBy: q.preparedBy,
    items: q.items.map((it, i) => ({ ...it, id: `it-pdf-${Date.now()}-${i + 1}` })),
    amountTry: t.gross.TRY, amountUsd: t.gross.USD, amountEur: t.gross.EUR, totalAmount: t.total, currency: t.currency,
    reasons: reviewReasons(q), fileName: name,
  };
  let r: any;
  try { r = await rpc(env, 'inbox_quote_pdf', { p_token: token, p: payload }); } catch (e) {
    return text(`❌ Kaydedilemedi: ${String((e as Error)?.message || e).slice(0, 150)}`, 502);
  }
  const money = (n: unknown, c: unknown) => `${trMoney(Number(n) || 0)} ${CUR_LABEL[String(c)] || String(c || 'TL')}`;
  if (r?.status === 'unauthorized') return text('❌ Anahtar geçersiz ya da iptal edilmiş (veya teklif ekleme yetkiniz yok).', 401);
  if (r?.status === 'duplicate') {
    return text(`⚠️ ${r.quote_number} zaten kayıtlı: ${r.customer} · ${money(r.total, r.currency)}. Yeni kayıt açılmadı.`, 200);
  }
  if (r?.status !== 'created') return text('❌ Beklenmeyen cevap, teklif kaydedilmedi.', 502);

  const reasons: string[] = Array.isArray(r.reasons) ? r.reasons : [];
  let msg = `✅ Kaydedildi: ${r.customer} · ${r.quote_number} · ${money(r.total, r.currency)} (KDV dahil)`;
  if (r.review) msg += `\n⚠️ Kontrol bekliyor: ${reasons.join('; ')}`;
  return text(msg, 200);
}

// ---- RAG: veritabanının bulduğu adaylardan doğru malzemeyi seçme ve teklif geçmişine soru sorma ----
const MATCH_PROMPT = `Bir tesisat malzemesi satıcısının firma fiyat listesi kalemlerini kendi malzeme kodlarıyla eşleştiriyorsun.
Her kalem için verilen ADAYLAR arasından AYNI ürünü seç: ürün tipi, model/seri (Model 67 ≠ 77, F4 ≠ F5, MKSF ≠ MKTY), ölçü (DN, inç; "Q 50" = DN50, 2" = DN50), PN/bar, bağlantı (flanşlı/dişli/yivli), alt tip (lug/wafer, kauçuk/metal, şamandıralı/ters kovalı) ve renk/kaplama aynı olmalı.
Malzeme adlarında kısaltma olur (KÜR. = küresel, FLŞ. = flanşlı, KOMP. = kompansatör). Emin değilsen ya da adaylarda aynı ürün yoksa code = null (ya da boş) ver. Yakın ama farklı ürünü ASLA seçme.`;

const MATCH_SCHEMA = obj({
  matches: { type: 'array', items: obj({ id: num, code: nullable(str) }) },
});

// Claude anahtarı yoksa Cloudflare'in ücretsiz modeli kullanılır ("yok" için boş kod)
const MATCH_SCHEMA_LLAMA = {
  type: 'object',
  properties: { matches: { type: 'array', items: { type: 'object', properties: { id: { type: 'number' }, code: { type: 'string' } }, required: ['id', 'code'] } } },
  required: ['matches'],
};

/** Yapılandırılmış cevap: Claude anahtarı varsa Claude, yoksa Workers AI (Llama) */
type Msg = { role: 'user' | 'assistant'; content: string };

const QWEN = '@cf/qwen/qwen3-30b-a3b-fp8';

/** Qwen ile düz yazı cevap (düşünme kapalı, <think> bölümü atılır) */
async function qwenText(env: Env, system: string, messages: Msg[], maxTokens: number): Promise<string> {
  const last = messages.length - 1;
  const r = await env.AI!.run(QWEN, {
    messages: [{ role: 'system', content: system }, ...messages.map((m, i) => (i === last ? { ...m, content: `${m.content}\n/no_think` } : m))],
    max_tokens: maxTokens,
    temperature: 0,
  });
  const raw = r?.response ?? r?.choices?.[0]?.message?.content ?? '';
  return (typeof raw === 'string' ? raw : JSON.stringify(raw)).replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

async function askModel(env: Env, system: string, user: string | Msg[], schema: { claude: unknown; llama: unknown } | null, maxTokens: number): Promise<string> {
  const messages: Msg[] = typeof user === 'string' ? [{ role: 'user', content: user }] : user;
  if (env.ANTHROPIC_API_KEY) {
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    const response = await client.messages.create({
      model: PRICELIST_MODEL,
      max_tokens: maxTokens,
      output_config: { effort: 'low', ...(schema ? { format: { type: 'json_schema', schema: schema.claude } } : {}) },
      system,
      messages,
    } as any);
    return (response.content as any[]).find(b => b.type === 'text')?.text || '';
  }
  // Önce ~6 kat ucuz Qwen (ücretsiz günlük kota daha çok işe yeter); cevap biçimi tutmazsa Llama 70B
  const cheap = await qwenText(env, schema
    ? `${system}\n\nCEVAP BİÇİMİ: Yalnızca bu JSON şemasına uyan tek bir JSON nesnesi yaz, başka hiçbir şey yazma:\n${JSON.stringify(schema.llama)}`
    : system, messages, Math.min(maxTokens, 4000)).catch(err => {
    if (/neuron|quota|4006|429/i.test(String((err as Error)?.message || err))) throw err;
    return '';
  });
  if (cheap) {
    if (!schema) return cheap;
    const a = cheap.indexOf('{'), b = cheap.lastIndexOf('}');
    if (a >= 0 && b > a) {
      try { return JSON.stringify(JSON.parse(cheap.slice(a, b + 1))); } catch { /* Llama'ya düş */ }
    }
  }
  const r = await env.AI!.run(LLAMA, {
    messages: [{ role: 'system', content: system }, ...messages],
    ...(schema ? { response_format: { type: 'json_schema', json_schema: schema.llama } } : {}),
    max_tokens: Math.min(maxTokens, 4000),
    temperature: 0,
  });
  return typeof r?.response === 'string' ? r.response : JSON.stringify(r?.response ?? '');
}

const aiError = (err: unknown) => {
  const msg = String((err as Error)?.message || err);
  if (err instanceof Anthropic.RateLimitError || /neuron|quota|4006|429/i.test(msg)) return json({ error: 'quota', message: msg.slice(0, 200) }, 429);
  return json({ error: 'ai', message: msg.slice(0, 200) }, 502);
};

async function handleMatch(req: Request, env: Env): Promise<Response> {
  if (!env.ANTHROPIC_API_KEY && !env.AI) return json({ error: 'no_ai' }, 503);
  if (!(await isLoggedIn(req, env))) return json({ error: 'unauthorized' }, 401);
  const body = await req.json().catch(() => null) as { items?: { id: number; name: string; code?: string; candidates: { code: string; name: string }[] }[] } | null;
  const items = (body?.items || []).slice(0, 25);
  if (!items.length) return json({ matches: [] });
  const text = items.map(it => `KALEM ${it.id}: ${it.name}${it.code ? ` [kod ${it.code}]` : ''}\n` +
    it.candidates.slice(0, 10).map(c => `  - ${c.code}: ${c.name}`).join('\n')).join('\n\n');
  try {
    const out = await askModel(env, MATCH_PROMPT, text, { claude: MATCH_SCHEMA, llama: MATCH_SCHEMA_LLAMA }, 8000);
    const parsed = out ? JSON.parse(out) : null;
    // Sadece o kalemin adaylarından biri kabul edilir
    const allowed = new Map(items.map(it => [Number(it.id), new Set(it.candidates.map(c => c.code))]));
    const matches = (parsed?.matches || [])
      .filter((m: any) => allowed.has(Number(m.id)))
      .map((m: any) => ({ id: Number(m.id), code: m.code && allowed.get(Number(m.id))!.has(m.code) ? m.code : null }));
    return json({ matches });
  } catch (err) {
    return aiError(err);
  }
}

const ASK_PROMPT = `Enyap Isı'nın teklif ve satış asistanısın. Kullanıcının sorusunu YALNIZCA verilen teklif satırlarına dayanarak Türkçe, kısa ve net cevapla.
Fiyatları para birimiyle yaz, tarih ve firma adını belirt. Satırlarda cevap yoksa "Kayıtlarda bulamadım" de; tahmin etme, uydurma.
"SÜZGEÇ" satırı varsa satırlar o tarih/firma/duruma göre seçilmiştir; hepsi bu kapsamdadır.`;

async function handleAsk(req: Request, env: Env): Promise<Response> {
  if (!env.ANTHROPIC_API_KEY && !env.AI) return json({ error: 'no_ai' }, 503);
  if (!(await isLoggedIn(req, env))) return json({ error: 'unauthorized' }, 401);
  const body = await req.json().catch(() => null) as { question?: string; context?: string } | null;
  const question = String(body?.question || '').slice(0, 500);
  const context = String(body?.context || '').slice(0, 30000);
  if (!question.trim()) return json({ answer: '' });
  try {
    const answer = await askModel(env, ASK_PROMPT, `BUGÜN: ${new Date().toISOString().slice(0, 10)}\n\nTEKLİF SATIRLARI (tarih | firma | teklif no | durum | ürün | miktar | fiyat):\n${context || '(bulunamadı)'}\n\nSORU: ${question}`, null, 4000);
    return json({ answer });
  } catch (err) {
    return aiError(err);
  }
}

// ---- Müşteri talebi okuma (el yazısı fotoğrafı, WhatsApp yazısı, Excel metni) ----
// Model yalnızca talebi satırlara çevirir; doğru ürünü seçmek uygulamada kurallarla ve kullanıcı onayıyla yapılır.
const VISION = '@cf/mistralai/mistral-small-3.1-24b-instruct';
const VISION_BACKUP = '@cf/meta/llama-3.2-11b-vision-instruct';

const REQUEST_PROMPT = `Isıtma/tesisat malzemesi satan bir firmaya gelen müşteri talebini satırlara ayırırsın.
Her ürün için bir satır yaz:
- "text": talepte yazdığı haliyle (okuduğun gibi, düzeltmeden)
- "item": ürünün açık hali, Türkçe (ör. "200 lt genleşme tankı", "1000 lt tek serpantinli boyler", "2\\" küresel vana")
- "qty": adet sayısı. "1+1+1+1" ya da "=4" gibi toplamları hesapla. Adet yazmıyorsa 1.
- "unit": "Adet", "Metre", "Takım", "Paket", "Kg" ya da "Set"
- "unsure": okumadığın ya da emin olmadığın satırda true
KURALLAR:
- Tırnak/aynen işaretleri (", 〃, "aynı", "aynen") üstteki satırın o sütundaki kelimesi demektir; yerine koy.
- El yazısında "lt" harfleri "Ct", "lf" gibi görünebilir; litre sayısı olan tank/boyler satırlarında "lt" kabul et.
- Marka yazılmamışsa marka EKLEME. Ölçü, basınç (bar), adet uydurma.
- Ürün olmayan şeyleri (tarih, imza, logo, başlık, toplam çizgisi) satır yapma.
CEVAP: Yalnızca şu JSON: {"customer": "talepte firma adı geçiyorsa, yoksa boş", "lines": [{"text": "", "item": "", "qty": 1, "unit": "Adet", "unsure": false}]}`;

/** Serbest model cevabından JSON (nesne ya da dizi) çıkarır; ```json bloklarını da tanır */
const parseLooseAny = (raw: string): any => {
  const s = String(raw || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```(?:json)?/gi, '');
  for (const [o, c] of [['{', '}'], ['[', ']']] as const) {
    const a = s.indexOf(o), b = s.lastIndexOf(c);
    if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch { /* sonraki */ } }
  }
  return null;
};

const parseLoose = (raw: unknown) => {
  if (raw && typeof raw === 'object') return raw as any;
  const s = String(raw || '').replace(/<think>[\s\S]*?<\/think>/g, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
};

async function readImageRequest(env: Env, image: string): Promise<any> {
  try {
    const r = await env.AI!.run(VISION, {
      messages: [
        { role: 'system', content: REQUEST_PROMPT },
        { role: 'user', content: [{ type: 'text', text: 'Bu talebi satırlara ayır.' }, { type: 'image_url', image_url: { url: image } }] },
      ],
      max_tokens: 2000,
      temperature: 0,
    });
    const out = parseLoose(r?.response ?? r?.choices?.[0]?.message?.content);
    if (out?.lines) return out;
  } catch (err) {
    if (/neuron|quota|4006|429/i.test(String((err as Error)?.message || err))) throw err;
  }
  // Yedek model: ilk kullanımda Meta lisansının kabulü istenir
  const run = () => env.AI!.run(VISION_BACKUP, {
    messages: [{ role: 'system', content: REQUEST_PROMPT }, { role: 'user', content: 'Bu talebi satırlara ayır.' }],
    image,
    max_tokens: 2000,
    temperature: 0,
  });
  let r: any;
  try { r = await run(); } catch (err) {
    if (!/agree/i.test(String((err as Error)?.message || err))) throw err;
    await env.AI!.run(VISION_BACKUP, { prompt: 'agree' }).catch(() => undefined);
    r = await run();
  }
  return parseLoose(r?.response);
}

async function handleRequestRead(req: Request, env: Env): Promise<Response> {
  if (!env.AI) return json({ error: 'no_ai' }, 503);
  if (!(await isLoggedIn(req, env))) return json({ error: 'unauthorized' }, 401);
  const body = await req.json().catch(() => null) as { image?: string; text?: string } | null;
  const image = String(body?.image || '');
  const text = String(body?.text || '').slice(0, 12000);
  if (!image && !text.trim()) return json({ lines: [] });
  if (image && (!/^data:image\/(jpeg|png|webp);base64,/.test(image) || image.length > 4_000_000)) return json({ error: 'bad_image' }, 400);
  try {
    const out = image ? await readImageRequest(env, image) : parseLoose(await qwenText(env, REQUEST_PROMPT, [{ role: 'user', content: text }], 3000));
    const lines = (Array.isArray(out?.lines) ? out.lines : []).slice(0, 80).map((l: any) => ({
      text: String(l?.text || l?.item || '').slice(0, 200),
      item: String(l?.item || l?.text || '').slice(0, 200),
      qty: Number(l?.qty) > 0 ? Number(l.qty) : 1,
      unit: ['Adet', 'Metre', 'Takım', 'Paket', 'Kg', 'Set'].includes(l?.unit) ? l.unit : 'Adet',
      unsure: !!l?.unsure,
    })).filter((l: any) => l.item.trim());
    return json({ customer: String(out?.customer || '').slice(0, 120), lines });
  } catch (err) {
    return aiError(err);
  }
}

// ---- Teklif taslağı ajanı ----
// Döngü cihazda döner: model her adımda araç ister, araçları uygulama cihazdaki veriyle (ve katalog aramasıyla) çalıştırır,
// sonuçları geri yollar; model yeterli bilgiyi toplayınca taslağı verir. Worker sadece modele aracılık eder, veri tutmaz.
const AGENT_PROMPT = `Enyap Isı'nın (ısıtma/tesisat malzemesi satıcısı) teklif taslağı ajanısın. Kullanıcının isteğinden bir fiyat teklifi TASLAĞI hazırlarsın; kaydetmeyi kullanıcı yapar.

ARAÇLAR (her adımda bir veya birkaç araç çağırabilirsin, aynı adımdaki çağrılar birlikte çalışır):
- cari_bul(arg: firma adı): kayıtlı carilerde en benzer firmaları verir.
- son_teklifler(arg: carinin TAM adı): o firmaya verilen son teklifleri (ödeme vadesi, kalemler, iskontolar) verir.
- urun_ara(arg: kısa ürün ifadesi, ör. "küresel vana 2\""): kendi kataloğumuzda kod, ad, liste fiyatı verir.
- fiyat_gecmisi(arg: kod ya da ürün ifadesi): bu ürünü en son kime kaçtan, kaç iskontoyla verdiğimizi verir.

ÇALIŞMA SIRASI:
1. Firmayı cari_bul ile bul; aynı adımda her ürün için urun_ara çağır.
2. Firma bulunduysa son_teklifler ile vadesini ve o firmaya genelde verilen iskontoyu öğren.
3. Bir ürün için birden çok aday varsa ölçüsü (DN, inç), tipi ve markası istenene uyanı seç; firmaya daha önce verilmiş olan öncelikli. Uygun aday yoksa farklı bir ifadeyle bir kez daha ara.
4. Bilgi yeterliyse done = true yap ve draft'ı doldur.

KURALLAR:
- Kod, fiyat, iskonto UYDURMA: sadece araç sonuçlarında ya da kullanıcının isteğinde geçen değerleri kullan. Bulamadığın ürünü code boş, adını isteğe göre yazarak ekle.
- İskonto: kullanıcı söylediyse onu; "geçen seferki/her zamanki" dediyse ya da söylemediyse firmanın son tekliflerinde o ürüne veya benzer ürünlere verilen iskontoyu kullan; hiç yoksa 0.
- Miktar söylenmediyse 1. Birim: Adet, Metre, Takım, Paket, Kg, Set.
- En fazla 6 adımda bitir. done = false iken draft boş kalabilir.
- reply: kullanıcıya ne yaptığını ve emin olmadığın noktaları anlatan 1-2 kısa Türkçe cümle.`;

const AGENT_TOOLS = ['cari_bul', 'son_teklifler', 'urun_ara', 'fiyat_gecmisi'];

const agentItem = {
  code: str, name: str, quantity: num, unit: str, unitPrice: num, currency: str, discount: num,
};
const AGENT_SCHEMA = obj({
  calls: { type: 'array', items: obj({ tool: { type: 'string', enum: AGENT_TOOLS }, arg: str }) },
  done: { type: 'boolean' },
  reply: str,
  draft: nullable(obj({
    customerName: str,
    paymentTerm: str,
    notes: str,
    items: { type: 'array', items: obj(agentItem) },
  })),
});

const AGENT_SCHEMA_LLAMA = {
  type: 'object',
  properties: {
    calls: { type: 'array', items: { type: 'object', properties: { tool: { type: 'string', enum: AGENT_TOOLS }, arg: { type: 'string' } }, required: ['tool', 'arg'] } },
    done: { type: 'boolean' },
    reply: { type: 'string' },
    draft: {
      type: 'object',
      properties: {
        customerName: { type: 'string' }, paymentTerm: { type: 'string' }, notes: { type: 'string' },
        items: { type: 'array', items: { type: 'object', properties: Object.fromEntries(Object.entries(agentItem).map(([k, v]) => [k, { type: v.type }])), required: ['name', 'quantity'] } },
      },
      required: ['customerName', 'items'],
    },
  },
  required: ['calls', 'done', 'reply'],
};

/** Ajan adımı Qwen ile: JSON şeması yerine talimatla JSON istenir, cevaptaki ilk { … } alınır; biçim tutmazsa null */
async function agentWithQwen(env: Env, messages: Msg[]): Promise<Step | null> {
  const last = messages.length - 1;
  const r = await env.AI!.run(QWEN, {
    messages: [
      { role: 'system', content: `${AGENT_PROMPT}\n\nCEVAP BİÇİMİ: Yalnızca tek bir JSON nesnesi yaz, başka hiçbir şey yazma: {"calls":[{"tool":"...","arg":"..."}],"done":false,"reply":"...","draft":null} — bitince done=true ve draft={"customerName":"","paymentTerm":"","notes":"","items":[{"code":"","name":"","quantity":1,"unit":"Adet","unitPrice":0,"currency":"TRY","discount":0}]}` },
      ...messages.map((m, i) => (i === last ? { ...m, content: `${m.content}\n/no_think` } : m)),
    ],
    max_tokens: 2000,
    temperature: 0,
  });
  const raw = r?.response ?? r?.choices?.[0]?.message?.content ?? '';
  const text = (typeof raw === 'string' ? raw : JSON.stringify(raw)).replace(/<think>[\s\S]*?<\/think>/g, '');
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    const step = JSON.parse(text.slice(a, b + 1));
    return Array.isArray(step?.calls) && typeof step?.done === 'boolean' ? step : null;
  } catch {
    return null;
  }
}

type Step = { calls: { tool: string; arg: string }[]; done: boolean; reply?: string; draft?: unknown };

async function handleAgent(req: Request, env: Env): Promise<Response> {
  if (!env.ANTHROPIC_API_KEY && !env.AI) return json({ error: 'no_ai' }, 503);
  if (!(await isLoggedIn(req, env))) return json({ error: 'unauthorized' }, 401);
  const body = await req.json().catch(() => null) as { request?: string; today?: string; steps?: { answer: string; results: string }[] } | null;
  const request = String(body?.request || '').slice(0, 1000);
  if (!request.trim()) return json({ error: 'empty' }, 400);
  const steps = (body?.steps || []).slice(0, 8);
  // Sohbet geçmişi: istek → modelin araç istekleri → araç sonuçları → ...
  const messages: Msg[] = [{ role: 'user', content: `BUGÜN: ${String(body?.today || '').slice(0, 10)}\nİSTEK: ${request}` }];
  for (const s of steps) {
    messages.push({ role: 'assistant', content: String(s.answer).slice(0, 4000) });
    messages.push({ role: 'user', content: `ARAÇ SONUÇLARI:\n${String(s.results).slice(0, 8000)}` });
  }
  // Son adımda araç kullanmadan bitirmesi istenir
  if (steps.length >= 6) messages[messages.length - 1].content += '\n\nARTIK ARAÇ ÇAĞIRMA: done = true yap ve eldeki bilgiyle taslağı ver.';
  try {
    // Claude anahtarı yoksa önce ~6 kat ucuz Qwen denenir (günlük ücretsiz kota daha çok taslağa yeter); olmazsa Llama 70B
    if (!env.ANTHROPIC_API_KEY) {
      const cheap = await agentWithQwen(env, messages).catch(err => {
        if (/neuron|quota|4006|429/i.test(String((err as Error)?.message || err))) throw err;
        return null;
      });
      if (cheap) return json({ answer: JSON.stringify(cheap), step: cheap });
    }
    const out = await askModel(env, AGENT_PROMPT, messages, { claude: AGENT_SCHEMA, llama: AGENT_SCHEMA_LLAMA }, 3000);
    const parsed = JSON.parse(out || '{}');
    return json({ answer: out, step: parsed });
  } catch (err) {
    return aiError(err);
  }
}

/**
 * Tarayıcı güvenlik başlıkları (her cevaba): site başka sitenin içine gömülemez (tıklama tuzağı),
 * dosya türü tahmin edilmez, adres dışarıya tam gitmez, yalnız HTTPS. Mikrofon/kamera yalnız bu sitede.
 */
const SECURITY_HEADERS: Record<string, string> = {
  'x-frame-options': 'SAMEORIGIN',
  'content-security-policy': "frame-ancestors 'self'; object-src 'none'; base-uri 'self'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'strict-transport-security': 'max-age=31536000',
  'permissions-policy': 'camera=(self), microphone=(self), geolocation=(self), payment=()',
};

function secure(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!out.headers.has(k)) out.headers.set(k, v);
  return out;
}

export default {
  async fetch(req: Request, env: Env, ctx: { waitUntil: (p: Promise<unknown>) => void }): Promise<Response> {
    return secure(await route(req, env, ctx));
  },
};

async function route(req: Request, env: Env, ctx: { waitUntil: (p: Promise<unknown>) => void }): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/ai/') && req.method === 'POST') env = withUsage(req, env, ctx, url.pathname.slice(8));
    if (url.pathname === '/api/ai/voice' && req.method === 'POST') return handleVoice(req, env);
    if (url.pathname === '/api/ai/pdf' && req.method === 'POST') return handlePdf(req, env);
    if (url.pathname === '/api/ai/request' && req.method === 'POST') return handleRequestRead(req, env);
    if (url.pathname === '/api/ai/pricelist' && req.method === 'POST') return handlePriceList(req, env, ctx);
    // Fiyat listesi okuma yolu: Claude anahtarı varsa her sayfa resim + yazıyla Claude'a okutulur
    if (url.pathname === '/api/ai/pricelist-mode') return json({ claude: !!env.ANTHROPIC_API_KEY });
    if (url.pathname === '/api/ai/match' && req.method === 'POST') return handleMatch(req, env);
    if (url.pathname === '/api/ai/ask' && req.method === 'POST') return handleAsk(req, env);
    if (url.pathname === '/api/ai/agent' && req.method === 'POST') return handleAgent(req, env);
    if (url.pathname === '/api/inbox/quote-pdf' && req.method === 'POST') return handleInboxPdf(req, env);
    if (url.pathname === '/api/push/send' && req.method === 'POST') return handlePushSend(req);
    // Mesajın bildirimi telefona düştü (sw.js): sohbette çift tik
    if (url.pathname === '/api/chat/delivered' && req.method === 'POST') {
      const id = ((await req.json().catch(() => null)) as { id?: unknown } | null)?.id;
      if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) return json({ error: 'bad_request' }, 400);
      const key = env.SUPABASE_PUBLISHABLE_KEY || SUPABASE_KEY;
      const r = await fetch(`${env.SUPABASE_URL || SUPABASE_URL}/rest/v1/rpc/job_message_delivered`, { method: 'POST', headers: { apikey: key, 'content-type': 'application/json' }, body: JSON.stringify({ p_id: id }) });
      return json({ ok: r.ok }, r.ok ? 200 : 502);
    }
    if (url.pathname === '/api/rates') return handleRates();
    if (url.pathname === '/share-target') return handleShare(req, url);
    if (url.pathname.startsWith('/api/')) return json({ error: 'not_found' }, 404);
    return env.ASSETS.fetch(req);
}
