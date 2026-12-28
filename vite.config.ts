import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { execFileSync } from 'child_process';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

/** Part of every build, so a release can never go out without its page text, app.html and sitemap. */
const prerender = (): Plugin => {
  let outDir = 'dist';
  return {
    name: 'biocart-prerender',
    apply: 'build',
    configResolved(c) { outDir = path.resolve(c.root, c.build.outDir); },
    closeBundle() {
      execFileSync(process.execPath, [path.resolve(__dirname, 'node_modules/tsx/dist/cli.mjs'), path.resolve(__dirname, 'scripts/prerender.ts'), outDir], { stdio: 'inherit' });
    },
  };
};

export default defineConfig(({ command }) => {
  return {
    // The published site carries no developer messages, comments or readable copy of the source.
    esbuild: command === 'build' ? { pure: ['console.log', 'console.info', 'console.debug'], drop: ['debugger'], legalComments: 'none' as const } : {},
    plugins: [react(), tailwindcss(), prerender()],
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
          // The first script and style keep the same address in every release, because product pages made by the
          // server (functions/src/storefront.ts) are cached and must work after the next release too. They are
          // outside /assets, where files are cached for a year.
          entryFileNames: 'app/main.js',
          assetFileNames: (asset) => (asset.names?.includes('index.css') ? 'app/main.css' : 'assets/[name]-[hash][extname]'),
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
