import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import fs from 'fs';
import {defineConfig, type Plugin} from 'vite';

// pdf.js'in yazı tipi eşlemeleri (cMap) ve standart yazı tipleri: bunlar olmadan bazı
// fiyat listesi PDF'lerinin yazısı boş okunur. Derlemede /pdfjs/ altına kopyalanır.
function pdfjsAssets(): Plugin {
  const src = path.resolve(__dirname, 'node_modules/pdfjs-dist');
  const dirs = ['cmaps', 'standard_fonts', 'wasm'];
  return {
    name: 'pdfjs-assets',
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const file = path.join(src, decodeURIComponent((req.url || '').split('?')[0]));
        if (!file.startsWith(src) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return next();
        fs.createReadStream(file).pipe(res);
      });
    },
    writeBundle(opts) {
      const out = opts.dir || path.resolve(__dirname, 'dist');
      for (const d of dirs) fs.cpSync(path.join(src, d), path.join(out, 'pdfjs', d), {recursive: true});
    },
  };
}

// OCR (tesseract) dosyaları: eski resim teklif PDF'ini okumak için, yalnız gerektiğinde /ocr/ altından iner
function ocrAssets(): Plugin {
  const nm = path.resolve(__dirname, 'node_modules');
  const files: Record<string, string> = {
    'worker.min.js': 'tesseract.js/dist/worker.min.js',
    'tesseract-core-simd-lstm.wasm.js': 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
    'tesseract-core-lstm.wasm.js': 'tesseract.js-core/tesseract-core-lstm.wasm.js',
    'tur.traineddata.gz': '@tesseract.js-data/tur/4.0.0_best_int/tur.traineddata.gz',
  };
  return {
    name: 'ocr-assets',
    configureServer(server) {
      server.middlewares.use('/ocr', (req, res, next) => {
        const f = files[(req.url || '').split('?')[0].slice(1)];
        if (!f) return next();
        if (f.endsWith('.js')) res.setHeader('content-type', 'text/javascript');
        fs.createReadStream(path.join(nm, f)).pipe(res);
      });
    },
    writeBundle(opts) {
      const out = path.join(opts.dir || path.resolve(__dirname, 'dist'), 'ocr');
      fs.mkdirSync(out, {recursive: true});
      for (const [name, f] of Object.entries(files)) fs.copyFileSync(path.join(nm, f), path.join(out, name));
    },
  };
}

// Yayındaki sürüm: uygulama /version.json'u okuyup yeni sürüm var mı bakar
function versionFile(version: string, commit: string): Plugin {
  return {
    name: 'version-file',
    writeBundle(opts, bundle) {
      const out = opts.dir || path.resolve(__dirname, 'dist');
      fs.writeFileSync(path.join(out, 'version.json'), JSON.stringify({version, commit}));
      // Önbellek adı sürüme bağlanır; service worker sürümün bütün ekran dosyalarını listeden önceden indirir
      const sw = path.join(out, 'sw.js');
      if (!fs.existsSync(sw)) return;
      const assets = Object.keys(bundle).filter(f => /^assets\/.+\.(js|css)$/.test(f)).sort().map(f => '/' + f);
      const entry = Object.values(bundle).find(f => f.type === 'chunk' && f.isEntry)?.fileName || '';
      let code = fs.readFileSync(sw, 'utf8');
      for (const [from, to] of [
        ["'enyap-shell-dev'", JSON.stringify('enyap-shell-' + version + (commit && '-' + commit))],
        ['const ASSETS = [];', `const ASSETS = ${JSON.stringify(assets)};`],
        ["const ENTRY = '';", `const ENTRY = ${JSON.stringify(entry)};`],
      ]) {
        if (!code.includes(from)) throw new Error('sw.js içinde bulunamadı: ' + from);
        code = code.replace(from, () => to);
      }
      fs.writeFileSync(sw, code);
    },
  };
}

/** index.html'deki erken istek (bildirimle açılış) sunucu adresini uygulamayla aynı yerden alır */
function earlyRecord(): Plugin {
  return {
    name: 'early-record',
    transformIndexHtml(html) {
      const src = fs.readFileSync(path.resolve(__dirname, 'src/lib/supabase.ts'), 'utf8');
      const get = (env: string) => process.env[env] || new RegExp(env + " \\|\\| '([^']+)'").exec(src)?.[1];
      const url = get('VITE_SUPABASE_URL'), key = get('VITE_SUPABASE_PUBLISHABLE_KEY');
      if (!url || !key) throw new Error('index.html: Supabase adresi bulunamadı');
      return html.replaceAll('%SB_URL%', url).replaceAll('%SB_KEY%', key).replaceAll('%SB_REF%', new URL(url).hostname.split('.')[0]);
    },
  };
}

export default defineConfig(() => {
  // Sürüm etiketi: hangi commit'in yayında olduğu uygulamada (Kullanım kılavuzu altında) görünür
  const sha = (process.env.WORKERS_CI_COMMIT_SHA || '').slice(0, 7);
  const version = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8')).version;
  const built = new Date().toLocaleString('tr-TR', {timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'});
  return {
    define: {
      __APP_BUILD__: JSON.stringify([sha, built].filter(Boolean).join(' · ')),
      // Aynı sürüm numarasıyla iki yayın çıkarsa ayırt etmek için (lib/appUpdate.ts)
      __APP_COMMIT__: JSON.stringify(sha),
      // Uygulama sürümü (sağ üstte): her güncellemede package.json'daki "version" artırılır
      __APP_VERSION__: JSON.stringify(version),
    },
    plugins: [react(), tailwindcss(), pdfjsAssets(), ocrAssets(), versionFile(version, sha), earlyRecord()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
