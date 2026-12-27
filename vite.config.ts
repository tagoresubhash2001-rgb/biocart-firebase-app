import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(({ command }) => {
  return {
    // The published site carries no developer messages, comments or readable copy of the source.
    esbuild: command === 'build' ? { pure: ['console.log', 'console.info', 'console.debug'], drop: ['debugger'], legalComments: 'none' as const } : {},
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    build: {
      sourcemap: false,
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor': ['react', 'react-dom'],
            'ui': ['lucide-react', 'motion/react'],
            'firebase': ['firebase/app', 'firebase/auth', 'firebase/firestore']
          }
        }
      }
    }
  };
});
