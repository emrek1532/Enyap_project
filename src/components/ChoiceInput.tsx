import React, { useEffect, useState } from 'react';
import { SuggestInput } from './SuggestInput';
import { foldTr } from '../lib/materials';

type Opt = { value: string; label: string };

/**
 * Seçim kutusu yerine yazılan kutu (Birim, Döviz): tablette odaklanınca seçim penceresi açılmaz.
 * Harf yazınca uyan seçenek gelir (a → Adet, e → EUR); Enter/Tab seçip sonraki alana geçer.
 * Hiç yazmadan Enter/Tab mevcut değerle geçer. Parmakla dokununca tüm seçenekler listelenir.
 */
export const ChoiceInput: React.FC<{
  value: string;
  options: Opt[];
  onChange: (value: string) => void;
  className?: string;
  title?: string;
}> = ({ value, options, onChange, className, title }) => {
  const labelOf = (v: string) => options.find(o => o.value === v)?.label ?? v;
  const [text, setText] = useState(labelOf(value));
  useEffect(() => { setText(labelOf(value)); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps

  const q = foldTr(text.trim());
  const current = options.find(o => o.value === value);
  // Yazılmamışsa (kutuda mevcut değer duruyorsa) hepsi, mevcut olan başta; yazıldıysa baş harfi uyanlar
  const suggestions = !q || q === foldTr(labelOf(value))
    ? [...(current ? [current] : []), ...options.filter(o => o !== current)]
    : options.filter(o => foldTr(o.label).startsWith(q) || foldTr(o.value).startsWith(q));

  const commit = () => {
    const m = suggestions[0];
    if (q && m && q !== foldTr(labelOf(value))) onChange(m.value);
    else setText(labelOf(value));
  };

  return (
    <div onFocus={(e) => {
      const el = e.target as HTMLInputElement;
      // Tamamı seçili gelsin: yazılan harf eski değerin yerine geçer
      window.setTimeout(() => { if (document.activeElement === el) el.select(); }, 0);
    }}>
      <SuggestInput<Opt>
        value={text}
        onChange={setText}
        onPick={o => { onChange(o.value); setText(o.label); }}
        onBlur={commit}
        suggestions={suggestions}
        getKey={o => o.value}
        minChars={0}
        title={title}
        inputClassName={className}
        renderItem={o => <span className="text-xs font-semibold text-slate-800">{o.label}</span>}
      />
    </div>
  );
};
