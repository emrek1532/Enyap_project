# Kestirme: iPhone/iPad'den teklif PDF'i gönderme ("Enyap'a Gönder")

Bu dosya `CLAUDE.md`'den taşındı; yalnız bu konuda çalışırken oku.

## Akış
1. Uygulamada **Kestirme anahtarı** (üst çubukta anahtar simgesi; telefonda Diğer menüsü) → "Anahtar oluştur". Anahtar (`eny_` + 48 hane) yalnız o an görünür; veritabanında SHA-256 özeti durur (`upload_tokens`). En fazla 5 açık anahtar; "İptal et" ile kapatılır (`revoke_upload_token`).
2. Kestirme PDF'i `POST /api/inbox/quote-pdf` adresine `Authorization: Bearer <anahtar>` başlığıyla gönderir (gövde: dosya, multipart form ya da `{pdf: base64}`; en fazla 15 MB).
3. Worker (`handleInboxPdf`) PDF'i `unpdf` ile satırlara çevirir, `src/lib/pdfParse.ts` (uygulamadaki "PDF'ten doldur" ile aynı kod) ile okur: firma, telefon, teklif no, tarih, vade, teklifi veren, kalemler, ara toplam, KDV, G.TOPLAM. Kalem bulunamazsa Llama yedeği.
4. RPC `inbox_quote_pdf` (anahtar doğrulanır, işlem anahtar sahibi adına yapılır): aynı teklif no varsa kayıt açmaz; firma Mikro ünvanı/adıyla birebir, yoksa sıkı benzerlikle (`private.firm_core`) eşlenir (yeni cari açılmaz); teklif `quotes`'a mevcut yapıyla girer; teklife bağlı "Teklif yüklendi" talebi açılır.
5. PDF (ek adı "Firma kısa adı TeklifNo GG-AA-YYYY.pdf", ör. "Murat Doğalgaz 70131 11-12-2026.pdf"; `inboxFileName`) `requests` kovasına 10 dakikalık tek kullanımlık izinle (`private.inbox_slots`, depolama kuralı `requests_files_inbox_insert`) yüklenir, `inbox_attach_pdf` talebe ekler → teklif penceresinde "Ekler".
6. **Kontrol bekliyor** (`review_pending`): kalem net toplamı / KDV / G.TOPLAM PDF'ten 1 kuruştan fazla farklıysa, alan okunamadıysa (teklif no, firma, tarih, vade, KDV, toplam, kalem), kalemler yapay zekâyla okunduysa, firma benzer adla eşlendiyse ya da carilerde yoksa. Neden teklif notuna yazılır ("Kestirme ile PDF'ten yüklendi · Kontrol: …").
7. Cevap düz yazı: `✅ Kaydedildi: Firma · No · Tutar TL (KDV dahil)` (+ `⚠️ Kontrol bekliyor: …`), aynı no'da `⚠️ … zaten kayıtlı … Yeni kayıt açılmadı.`

## Kestirme kurulumu (iPhone/iPad, Kestirmeler uygulaması)
1. Enyap → **Kestirme anahtarı** → cihaz adı yazın → **Anahtar oluştur** → anahtarı ve adresi kopyalayın.
2. **Kestirmeler** → sağ üst **+** → adı **Enyap'a Gönder** yapın.
3. Alttaki **ⓘ (Ayrıntılar)** → **Paylaşma Sayfasında Göster**'i açın → girdi türlerinden yalnız **PDF'ler** (ya da Dosyalar) seçili kalsın.
4. Eylem ekle → **URL** → kopyaladığınız adresi yapıştırın (`https://…/api/inbox/quote-pdf`).
5. Eylem ekle → **URL'nin İçeriğini Al**: oku açın → **Yöntem: POST** → **Başlıklar**: Anahtar `Authorization`, Değer `Bearer eny_…` (Bearer, bir boşluk, anahtar) → **İstek Gövdesi: Dosya** → Dosya: **Kestirme Girdisi**.
6. Eylem ekle → **Bildirimi Göster** → metne **URL'nin İçerikleri** değişkenini koyun.
7. Bitti. Kullanım: PDF'i açın (WhatsApp, Mail, Dosyalar) → **Paylaş** → **Enyap'a Gönder**. Birkaç saniye sonra bildirimde firma, teklif no ve tutar görünür.
