import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import {execSync} from 'child_process';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

/**
 * ═══ BUILD-AZONOSÍTÓ ═══
 *
 * A felhasználó kérte, hogy lássa az appban, MELYIK verzió fut. Ez a
 * blokk build közben beégeti a verziót + a commit hasht + a dátumot.
 *
 * MIÉRT A COMMIT A LÉNYEG: a „v1.3.0" semmit nem mond, ha kétszer is
 * commitoltunk ugyanazzal a verzióval. A commit hash SOHA nem ismétlődik.
 * Ezzel egy pillantással eldönthető, hogy a böngésző a friss kódot futja-e,
 * vagy a gyorsítótárból a régit.
 */
function readBuildId(): string {
  const pkg = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, 'package.json'), 'utf8')) as {
    version?: string;
  };
  const version = pkg.version || '0.0.0';
  let commit = 'dev';
  try {
    commit = execSync('git rev-parse --short HEAD', {
      cwd: process.cwd(),
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim();
    // Ha a munkafa piszkos, azt is jelezzük — fontos a hibakereséshez.
    const dirty = execSync('git status --porcelain', {
      cwd: process.cwd(),
      encoding: 'utf8',
      stdio: 'pipe',
    }).trim();
    if (dirty) commit = `${commit}+`;
  } catch {
    // Git nélküli környezet (ZIP-ből kicsomagolva): marad a „dev".
  }
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const time = now.toISOString().slice(11, 16);
  return `${version}|${commit}|${date}|${time}`;
}

export default defineConfig(() => {
  return {
    define: {
      __BUILD_ID__: JSON.stringify(readBuildId()),
    },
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
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    /**
     * ═══ KÉT BELÉPŐ: az alkalmazás ÉS a prompt-előnézet ═══
     *
     * Enélkül a `preview.html` NEM kerülne be a buildbe — a dev módban
     * működne (a Vite middleware kiszolgálja), élesben viszont 404 lenne.
     * Ez pont az a fajta hiba, ami csak élesben derül ki: a fejlesztői
     * környezet zöld, a felhasználóé törött.
     */
    build: {
      rollupOptions: {
        input: {
          main: path.resolve(import.meta.dirname, 'index.html'),
          preview: path.resolve(import.meta.dirname, 'preview.html'),
        },
      },
    },
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react', 'motion/react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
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
