import {defineConfig} from 'vitest/config';

// Uygulamanın derleme ayarları (eklentiler, sw.js) testte gerekmez
export default defineConfig({test: {include: ['tests/**/*.test.ts'], environment: 'node', setupFiles: ['tests/setup.ts']}});
