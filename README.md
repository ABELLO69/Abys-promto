# Aby's Prompt Studio

Magyar nyelvű **építészeti látványterv-stúdió**: a felhasználó feltölt egy képet
(fotó, clay render vagy CAD), az AI elemzi, tisztázó kérdéseket tesz fel, majd egy
**rétegzett promptból fotorealisztikus render** készül — mérés-alapú geometria-,
kamera- és színmegőrzéssel.

## Futtatás

**Előfeltétel:** Node.js 20+ (a CI 20 és 22 alatt fut)

1. `npm install`
2. Másold a `.env.example`-t `.env`-re, és töltsd ki a kulcsokat
   (`GEMINI_API_KEY` kötelező; a renderhez `AZURE_FOUNDRY_ENDPOINT` + `AZURE_FOUNDRY_API_KEY`)
3. `npm run dev` → <http://localhost:3000>

> **Fontos:** a kód a `.env` fájlt olvassa, nem a `.env.local`-t.
> A `.env` soha nem kerül a gitbe (`.gitignore`).

## Parancsok

| parancs | mit csinál |
|---|---|
| `npm run dev` | fejlesztői szerver (Express + Vite middleware) |
| `npm test` | tesztek: unit + végponttól végpontig (hamis generátorral, 0 Ft) |
| `npm run lint` | típusellenőrzés: `tsc --noEmit` (strict) |
| `npm run build` | production build (`vite build`) |
| `npm run measure:ab` | A/B mérés futtatása |
| `npm run frissites` | frissítés-segéd |

## Szerkezet

```
server.ts                 # a végpont-regisztráció + preview/Vite/listen (~160 sor)
server/
  guard.ts                # hozzáférési kulcs + rate limit + napi költségkeret
  geminiRuntime.ts        # a Gemini-/Luna-hívások segédfüggvényei
  routes/                 # analyze, analyzeStream, meta, render, compare
  archvizPrompt.ts        # elemző rendszerprompt + mintapromptok
  renderPrompt.ts         # rétegzett render-prompt (FOTOREALISZTIKUS MEGJELENÉS)
  foundryImage.ts         # Azure AI Foundry generátor-hívás
src/
  App.tsx                 # a felület és a render-folyamat
  utils/                  # prompt-építés + ~30 MÉRŐESZKÖZ (kamera, keret, szín, szerkezet)
docs/                     # döntések, mérési jegyzőkönyv, elemzések (lásd lent)
```

## Mérés-vezérelt fejlesztés

A projekt alapelve: **minden jelentős döntésnek száma van.** A render után a
rendszer maga visszaméri a kameraeltolódást, a keretarányt, a színpontosságot és a
szerkezeti éleket — a döntések pedig dokumentálva vannak:

- `docs/DÖNTÉSEK.md` — a mért döntések és indokaik (egy helyen)
- `docs/MERESI_JEGYZOKONYV.md` — a mérések nyers jegyzőkönyve
- `docs/ARCHITEKTURA_ELEMZES.md` — a rendszer felépítéséről és ismert korlátairól

A mérőeszközök (`src/utils/colorAccuracy`, `frameDrift`, `cameraAudit`,
`structureEdge`…) külön modulok: a pipeline-ból kikapcsolhatók, de az eszköz és a
bizonyíték megmarad.

## CI

A GitHub Actions (`.github/workflows/ci.yml`) minden `master` branchre történő
push-nál lefuttatja: `npm ci` → típusellenőrzés → tesztek → build → szerver-indulás
(node 20 és 22 mátrixban).
