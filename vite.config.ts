import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      {
        name: 'build-cf-pages-worker',
        apply: 'build',
        async closeBundle(error?: Error): Promise<void> {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const workerEntry = path.resolve(__dirname, 'src/edge/cfPagesWorker.ts');
          if (fs.existsSync(distDir) && fs.existsSync(workerEntry)) {
            await esbuild.build({
              entryPoints: [workerEntry],
              outfile: path.join(distDir, '_worker.js'),
              bundle: true,
              format: 'esm',
              platform: 'browser',
              target: 'es2022',
              minify: true,
              define: {
                __BUILD_EDGE_PROXY_URL__: JSON.stringify(process.env.VITE_EDGE_PROXY_URL || ''),
                __BUILD_EDGE_PROXY_URLS__: JSON.stringify(
                  [
                    process.env.VITE_EDGE_PROXY_URL,
                    process.env.VITE_EDGE_PROXY_FALLBACK_URL,
                    process.env.VITE_EDGE_PROXY_FALLBACK,
                    process.env.VITE_EDGE_PROXY_URL_2,
                    process.env.VITE_EDGE_PROXY_URL_3,
                    process.env.VITE_EDGE_PROXY_CAM1_URL,
                    process.env.VITE_EDGE_PROXY_CAM1_FALLBACK_URL,
                    process.env.VITE_EDGE_PROXY_CAM2_URL,
                    process.env.VITE_EDGE_PROXY_CAM2_FALLBACK_URL,
                  ]
                    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
                    .join(',')
                ),
              },
            });
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
