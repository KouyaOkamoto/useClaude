// PC で npm run dev するときの設定（IDE の中では使われない）
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: '/DeepSeaGacha/',
  server: { proxy: { '/DeepSeaGacha/api': 'http://localhost:8080' } },
});
