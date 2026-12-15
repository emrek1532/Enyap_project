import React, { memo } from 'react';

/**
 * Sayfayı bellekte tutar: `active` false iken içi yeniden çizilmez (eski hali gizli durur),
 * true olunca en güncel verilerle bir kez güncellenir. Ana sayfaya dönüşü hızlandırır:
 * sayfa sıfırdan kurulmaz, yalnız değişen kısımlar güncellenir.
 */
export const KeepAlive = memo(
  ({ children }: { active: boolean; children?: React.ReactNode }) => <>{children}</>,
  (_prev, next) => !next.active,
);
