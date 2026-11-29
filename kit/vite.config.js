import { defineConfig } from 'vite';
import { sveltekit } from '@sveltejs/kit/vite';

export default defineConfig({
  plugins: [sveltekit()],
  server: {
    port: 9001,
    proxy: {
      '/api': {
        target: process.env.MEMO_API_TARGET || 'http://localhost:9000',
        changeOrigin: true
      }
    }
  }
});
