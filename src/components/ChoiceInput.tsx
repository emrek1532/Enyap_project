import React, { useRef } from 'react';
import { focusNextField } from './SuggestInput';
import { foldTr } from '../lib/materials';

type Opt = { value: string; label: string };

/**
 * Seçim kutusu yerine yazılan kutu (Birim, Döviz): hiçbir açılır liste/pencere açılmaz.
 * Harf yazınca baş harfi uyan seçenek gelir (a → Adet, e → EUR); Enter/Tab ile sonraki alana geçilir.
 * Hiç yazmadan geçince değer aynı kalır.
 */
export const ChoiceInput: React.FC<{
  value: string;
  options: Opt[];
  onChange: (value: string) => void;
  className?: string;
  title?: string;
}> = ({ value, options, onChange, className, title }) => {
  const ref = useRef<HTMLInputElement>(null);
  const label = options.find(o => o.value === value)?.label ?? value;
  // Tamamı seçili dursun: yazılan harf eski değerin yerine geçer
  const selectAll = () => window.setTimeout(() => { if (document.activeElement === ref.current) ref.current?.select(); }, 0);

  const handle = (typed: string) => {
    // Seçili metnin yerine yazılan harf(ler); seçim bozulduysa son harfe bak
    const q = foldTr(typed.trim());
    const pick = (s: string) => options.find(o => foldTr(o.label).startsWith(s) || foldTr(o.value).startsWith(s));
    const m = q ? pick(q) || pick(q.slice(-1)) : undefined;
    if (m && m.value !== value) onChange(m.value);
    selectAll();
  };

  return (
    <input
      ref={ref}
      type="text"
      value={label}
      title={title}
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
