// Uygulama dosyaları yüklenirken sayfa olaylarına bağlanır; testte tarayıcı yok
Object.assign(globalThis, { document: { addEventListener: () => undefined, visibilityState: 'visible' } });
