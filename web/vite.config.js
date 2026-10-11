import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5181,
    // 開発中は API だけサーバーへ回す
    proxy: {
      '/api': {
        target: `http://localhost:${process.env.KIKAN_API_PORT || 5180}`,
        changeOrigin: false,
      },
    },
  },
  build: {
    // 自動テストでは環境変数 KIKAN_WEB_OUTDIR で、班ごとに別のフォルダへ組み立てる
    outDir: process.env.KIKAN_WEB_OUTDIR || 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1200,
  },
});
