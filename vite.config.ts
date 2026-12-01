import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import { readFileSync } from 'node:fs';

// Hosted project registry: lets the app refuse builds that point at the wrong project.
const environments = JSON.parse(readFileSync(new URL('./supabase/environments.json', import.meta.url), 'utf8'));

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  define: {
    __INNOSYS_ENVIRONMENTS__: JSON.stringify({ staging: environments.staging, protected: environments.protected }),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
});
