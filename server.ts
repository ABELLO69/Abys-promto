import 'dotenv/config';
import type { NextFunction, Request, Response } from 'express';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'url';
import express from 'express';
import path from 'path';
import { SERVER_TIMEOUT_MS, getConfiguredApiKeyPool, MISSING_API_KEY_HINT } from './server/geminiRuntime.ts';
import { createServerGuard } from './server/guard.ts';
import { registerAnalyzeRoutes } from './server/routes/analyze.ts';
import { registerAnalyzeStreamRoutes } from './server/routes/analyzeStream.ts';
import { registerMetaRoutes } from './server/routes/meta.ts';
import { registerRenderRoutes } from './server/routes/render.ts';
import { registerCompareRoutes } from './server/routes/compare.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const isProduction = process.env.NODE_ENV === 'production';

async function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '50mb' }));
  app.use(express.urlencoded({ limit: '50mb', extended: true }));

  // ═══ VÉGPONT-REGISZTRÁCIÓ — minden modul a saját fájljában ═══
  const guard = createServerGuard();
  guard.registerGuardRoutes(app);
  registerAnalyzeRoutes(app, { runGuard: guard.runGuard });
  registerAnalyzeStreamRoutes(app, { runGuard: guard.runGuard });
  registerMetaRoutes(app);
  registerRenderRoutes(app, { runGuard: guard.runGuard });
  registerCompareRoutes(app, { runGuard: guard.runGuard });

  /**
   * ═══ PROMPT-ELŐNÉZET OLDAL — KULCS NÉLKÜL, 0 Ft ═══
   *
   * ═══ MIÉRT KÜLÖN OLDAL ÉS MIÉRT A VITE ELŐTT ═══
   *
   * A fő felületen az előnézet a `SELECTING_RENDER_MODEL` lépésben élt —
   * oda viszont csak ELEMZÉS után lehet eljutni, az elemzés pedig API-kulcsot
   * kér. Vagyis a „0 Ft-os, generálás nélküli" előnézet a gyakorlatban
   * ELÉRHETETLEN volt kulcs nélkül. Ez a hiba a felhasználót közvetlenül
   * érintette: nem tudott tesztelni.
   *
   * Ez az útvonal ezért:
   *   • KÜLÖN oldal (`/preview.html`), nem lépés a folyamatban;
   *   • a Vite middleware ELŐTT regisztrálva, tehát nem ütközik az SPA
   *     útvonalkezelésével;
   *   • nem érinti a fő alkalmazást — ha valami elromlik, csak ez az oldal
   *     romlik el, a stúdió nem.
   */
  app.get(['/preview', '/preview.html'], (req: Request, res: Response, next: NextFunction) => {
    const fileName = isProduction ? path.resolve(__dirname, 'dist', 'preview.html') : path.resolve(__dirname, 'preview.html');
    res.sendFile(fileName, (err) => {
      if (err) next();
    });
  });

  /**
   * ═══ A VITE KIKAPCSOLHATÓ A TESZTEKHEZ ═══
   *
   * A Vite dev-szerverként fut, és ÉLŐ kapcsolatokat tart (HMR websocket,
   * file-watcher). A végponttól végpontig tesztben ez BERAGADÁST okozott:
   * a teszt "átment", de a folyamat sosem lépett ki — 120 másodperc után
   * timeout. Egy beragadó teszt rosszabb, mint a semmi: a CI-t felakasztja.
   *
   * `DISABLE_VITE=1` esetén a szerver a Vite NÉLKÜL indul. Az API-végpontok
   * ilyenkor is teljesen működnek (azok nem a Vite-tól függenek) — csak a
   * felület forrás-moduljai nem érhetők el. Az e2e-teszt pontosan ezt
   * használja: az API-t méri, a felületet nem.
   */
  const disableVite = process.env.DISABLE_VITE === '1';

  if (!isProduction && !disableVite) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        /**
         * Az előnézet-oldalt a saját szerverünk szolgálja ki, de a moduljait
         * (src/preview-main.tsx, src/utils/*) a Vite-nak kell átfordítania.
         * A middleware módban ezért az `appType: 'spa'` mellett a Vite
         * kezeli a /src/* kéréseket — ez eddig is így volt.
         */
        fs: { strict: false },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (disableVite) {
    // Teszt-mód: nincs Vite. Az API él, a felület nem.
    app.get('/', (_req: Request, res: Response) => {
      res.status(200).type('html').send('<!-- Vite kikapcsolva (DISABLE_VITE=1) -->');
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  /**
   * ═══ A SZERVER OLDALI VERZIÓ-JELZÉS ═══
   *
   * A felhasználó kérte, hogy lássa, MELYIK verzió fut. Az app fejlécében
   * van a kliens-oldali azonosító, de az a BÖNGÉSZŐBEN futó JS-t írja le
   * — a szerveroldali kód ennél külön lehet régi.
   *
   * Ezért a szerver induláskor kiírja a saját verzióját. Ha a felhasználó
   * azt mondja „nem működött a javítás", a terminál első sora alapján
   * ELDÖNTHETŐ, hogy a régi vagy az új szerver fut.
   */
  const readServerBuild = (): string => {
    try {
      const pkg = JSON.parse(
        readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')
      ) as { version?: string };
      let commit = 'dev';
      try {
        commit = execSync('git rev-parse --short HEAD', {
          cwd: process.cwd(),
          encoding: 'utf8',
          stdio: 'pipe',
        }).trim();
        const dirty = execSync('git status --porcelain', {
          cwd: process.cwd(),
          encoding: 'utf8',
          stdio: 'pipe',
        }).trim();
        if (dirty) commit = `${commit}+`;
      } catch {
        // Git nélkül (ZIP) marad a „dev".
      }
      return `v${pkg.version || '0.0.0'} · ${commit}`;
    } catch {
      return 'v? · ?';
    }
  };

  const httpServer = app.listen(PORT, HOST, () => {
    const keyPool = getConfiguredApiKeyPool();
    const keySummary =
      keyPool.length > 0
        ? `Konfigurált Gemini kulcsok (${keyPool.length} db): ${keyPool.map((k) => k.label).join(', ')}`
        : MISSING_API_KEY_HINT;
    console.log(
      `ArchViz Prompt Studio SZERVER ${readServerBuild()} fut: http://${HOST}:${PORT} | ${keySummary}`
    );
  });
  httpServer.timeout = SERVER_TIMEOUT_MS;
  httpServer.requestTimeout = SERVER_TIMEOUT_MS;
  httpServer.keepAliveTimeout = 300_000;
  httpServer.headersTimeout = 305_000;
}

createApp();
