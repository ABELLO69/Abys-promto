# ArchViz Prompt Studio — Működésének javításai

## Előfeltételek
- Node.js + npx
- Az eredeti `node_modules/.vite` cache root-owned, ezért nem törölhető → Vite cache központ áthelyezve `/tmp/abyss-vite-cache`-re.

## Elvégzett módosítások

1. **`vite.config.ts`** — hozzáadva `cacheDir: '/tmp/abyss-vite-cache'` a Vite configba, hogy a cache egy írható helyre legyen.

2. **`src/components/ErrorBoundary.tsx`** — létrehozva, mivel a `main.tsx` importálta, de a fájl hiányzott:
   - React `Component` osztály `getDerivedStateFromError` + `componentDidCatch` implementációval.
   - Hibakezelő UI (h1 + p).

3. **`server.ts`** — a Vite `createServer` opciójába hozzáadva `root: path.resolve(import.meta.dirname)` is, hogy a Vite pontosan a projektkönyvtárt használja, így a `/src/*` modulok át tudnak fordítani.

4. **`src/main.tsx`** — korábban a `ErrorBoundary` importját hibás path-val importálta; a fájl most már létezik.

## Tesztelési eredmények
- A szerver `http://localhost:3000` -on HTTP 200-t ad vissza (root HTML).
- `/src/main.tsx` → HTTP 200, Vite transform (esbuild/JSX → JS).
- `/src/components/ErrorBoundary.tsx` → HTTP 200, Vite transform.
- `/src/index.css` → HTTP 200.
- A Vite dependency-optimalizáció nem áll meg (cache új helyen, most már működik).

## Megjegyzés
A szerver lefutása és a frontend modulok tesztelése egyetlen parancsban történt (`test-modulok.sh`), mert a környezetben a háttérprozesszusok időszakosan leállnak a tool-hívások között.
