/**
 * Bildirimin simgesi: başlığın başındaki işaret (🔎, ✏️ …) yazıdan çıkarılır, yerine satır başında zeminsiz renkli çizgi simge konur.
 * İşaretsiz gönderilen başlıklarda işaret yazıdan, o da yoksa bildirimin türünden seçilir.
 */
import type React from 'react';
import {
  Ban, BarChart3, Bell, CircleCheck, CircleHelp, ClipboardList, AlarmClock, Eye, FileText, Hourglass, Inbox, Lock, MessageCircle, NotebookPen,
  Package, Pencil, Phone, Pin, Search, ShoppingCart, Trash2, TriangleAlert, Truck, Upload, Wallet, Wrench,
} from 'lucide-react';

const ICONS: Record<string, [React.ElementType, string]> = {
  '🔎': [Search, '#7C3AED'], '✏': [Pencil, '#EA580C'], '✅': [CircleCheck, '#059669'], '📥': [Upload, '#0284C7'], '📨': [Inbox, '#0284C7'],
  '🛠': [Wrench, '#B45309'], '🚫': [Ban, '#E11D48'], '⚠': [TriangleAlert, '#E11D48'], '🗑': [Trash2, '#E11D48'], '📦': [Package, '#0D9488'],
  '🛒': [ShoppingCart, '#C026D3'], '🚚': [Truck, '#2563EB'], '📝': [NotebookPen, '#CA8A04'], '📌': [Pin, '#CA8A04'], '⏰': [AlarmClock, '#E11D48'],
  '⏳': [Hourglass, '#EA580C'], '📞': [Phone, '#059669'], '💬': [MessageCircle, '#0891B2'], '❓': [CircleHelp, '#C026D3'], '📊': [BarChart3, '#4F46E5'],
  '📋': [ClipboardList, '#EA580C'], '👀': [Eye, '#7C3AED'], '🔐': [Lock, '#475569'], '💰': [Wallet, '#059669'], '📄': [FileText, '#0284C7'], '🔔': [Bell, '#CA8A04'],
};
const BY_TEXT: [RegExp, string][] = [
  [/^Kontrol bekleyen/i, '🔎'],
  [/^Teklif hatırlatma/i, '📞'],
  [/^(Yeni müşteri talebi|Yeni talep)|talep atadı/i, '📨'],
  [/^Bekleyen talep|talep teklif bekliyor|^Talep bekliyor/i, '⏳'],
  [/^Görev tamamlandı|onaylandı/i, '✅'],
  [/^Yeni görev/i, '📌'],
  [/^Satın alma/i, '🛒'],
  [/^Malzeme geldi|^Siparişe alındı/i, '📦'],
  [/özet/i, '📊'],
];
const BY_KIND: Record<string, string> = { quote: '📄', request: '📨', task: '📌', po: '🛒', money: '💰', other: '🔔' };
const LEAD = /^(\p{Extended_Pictographic}[\uFE0F\u200D\p{Extended_Pictographic}]*)\s*/u;

export function notifLook(title: string, kind: string): { Icon: React.ElementType; color: string; text: string } {
  const lead = title.match(LEAD);
  const mark = (lead?.[1] || BY_TEXT.find(([re]) => re.test(title))?.[1] || BY_KIND[kind] || '🔔').replace(/\uFE0F/g, '');
  const [Icon, color] = ICONS[mark] || ICONS['🔔'];
  return { Icon, color, text: (lead && title.slice(lead[0].length)) || title };
}
