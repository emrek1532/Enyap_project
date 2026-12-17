import React, { useRef } from 'react';
import { focusNextField } from './SuggestInput';
import { foldTr } from '../lib/materials';

type Opt = { value: string; label: string };

/**
 * Seçim kutusu yerine yazılan kutu (Birim, Döviz): hiçbir açılır liste/pencere açılmaz.
 * Harf yazınca baş harfi uyan seçenek gelir (a → Adet, e → EUR; aynı harf tekrar → sonraki); Enter/Tab ile sonraki alana geçilir.
 * Hiç yazmadan geçince değer aynı kalır.
 */
export const ChoiceInput: React.FC<{
  value: string;
  options: Opt[];
  onChange: (value: string) => void;
  className?: string;
  title?: string;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
}> = ({ value, options, onChange, className, title, placeholder, required, disabled }) => {
  const ref = useRef<HTMLInputElement>(null);
  const buf = useRef({ text: '', at: 0 });
  const label = options.find(o => o.value === value)?.label ?? value;
  // Tamamı seçili dursun: yazılan harf eski değerin yerine geçer
  const selectAll = () => window.setTimeout(() => { if (document.activeElement === ref.current) ref.current?.select(); }, 0);

  const handle = (typed: string) => {
    const t = foldTr(typed.trim());
    if (!t) { selectAll(); return; }
    const starts = (s: string) => options.filter(o => foldTr(o.label).startsWith(s) || foldTr(o.value).startsWith(s));
    const ch = t.slice(-1);
    // Peş peşe hızlı yazılan harfler birleşir (şa → Şahsi, şi → Şirket; 9 → 90 GÜN)
    const now = Date.now();
    const joined = now - buf.current.at < 1200 ? buf.current.text + t : t;
    buf.current = { text: joined, at: now };
    const cycle = () => {
      // Aynı harfe tekrar basınca o harfle başlayan sonraki seçenek (Ş → Şahsi → Şirket)
      const list = starts(ch);
      const i = list.findIndex(o => o.value === value);
      buf.current = { text: ch, at: now };
      return list[(i + 1) % Math.max(1, list.length)];
    };
    const m = joined.length === 1 ? cycle() : (starts(joined)[0] || cycle());
    if (m && m.value !== value) onChange(m.value);
    selectAll();
  };

  return (
    <input
      ref={ref}
      type="text"
      value={label}
      title={title}
      placeholder={placeholder}
      required={required}
      disabled={disabled}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      spellCheck={false}
      onFocus={selectAll}
      onMouseUp={selectAll}
      onChange={(e) => handle(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !(e.ctrlKey || e.metaKey || e.altKey)) { e.preventDefault(); focusNextField(e.currentTarget); }
      }}
      className={className}
    />
  );
};
