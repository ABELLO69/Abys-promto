import { ArchVizModelId, LightingPresetId, ThinkingDepth } from '../utils/promptParser';
import type { OpenAiImageQuality, TokenUsageStats } from '../utils/tokenCost';

export type ImageQualityMode = 'balanced' | 'ultra';

export interface AttachedImage {
  dataUrl: string;
  base64: string;
  mimeType: string;
  name: string;
  width?: number;
  height?: number;
  /**
   * ═══ AZ EREDETI, TELJES FELBONTÁSÚ KÉP ═══
   *
   * A fájlból jött képnél itt marad a FELHASZNÁLÓ EREDETI fájlja. A
   * megjelenítéshez és az elemzéshez a kicsinyített `dataUrl` kell
   * (token-takarékos), de a RENDERHEZ az eredeti: a modell csak azt a
   * részletet tudja lerajzolni, amit LÁT.
   *
   * MÉRVE, miért kell: a `balanced` képmód 1024 px-re csökkentette a
   * bemenetet. A `látvány.jpeg` (1600×851) így 1024×545 lett, a render
   * pedig `resolveSizeForAspect(1024, 545)` = **1472×784** — PONTOSAN a
   * felhasználó kimenete. Vagyis a modell 0,56 MP-t látott egy 1,36 MP-es
   * forrásból. Az eredetiből ugyanaz a lánc 1504×800-at ad.
   *
   * Opcionális: ha nincs (pl. beillesztett kép), a `dataUrl` megy, ahogy
   * eddig.
   */
  original?: {
    dataUrl: string;
    base64: string;
    mimeType: string;
    width: number;
    height: number;
  };
}

export interface AppliedThinkingConfig {
  thinkingLevel: ThinkingDepth;
  includeThoughts: boolean;
}

export type TelemetryStepState = 'pending' | 'active' | 'completed';

export interface TelemetryStepStatus {
  state: TelemetryStepState;
  detail: string;
}

export interface AnalysisTelemetry {
  startedAt: number;
  finishedAt?: number;
  currentStep: 1 | 2 | 3 | 4;
  thoughtChunks: number;
  rotatedFromKey?: string;
  rotationNotice?: string;
  skippedCooldownKeys?: number;
  steps: {
    1: TelemetryStepStatus;
    2: TelemetryStepStatus;
    3: TelemetryStepStatus;
    4: TelemetryStepStatus;
  };
}

export interface ComparisonAnalysisResult {
  errors: string[];
  learnedRules: string[];
  newlyAddedRules: string[];
  correctedPrompt?: string;
  includeCorrectedPrompt: boolean;
  userNote?: string;
  model?: ArchVizModelId | string;
  keyLabel?: string;
  apiKeyHint?: string;
  usage?: TokenUsageStats;
  createdAt: number;
}

/**
 * ★ EGYETLEN KÉPGENERÁTOR: a Microsoft Foundry-n futó GPT-IMAGE-2 ★
 *
 * ═══ MIÉRT EZ (2026-11-26, MÉRVE) ═══
 * A korábbi `MAI-Image-2.7-Flash` a wire-en nem fogad `mask` mezőt, ezért
 * a kamera elmozdulását csak szöveggel lehetett tiltani — mérve: hiába
 * (3490 és 1060 karakteres prompt is 0,000% keret-eltérés). A GPT-Image-2
 * érti a maszkot, és a maszk védett részét a BEMENETBŐL hozza: ez fizikai
 * rögzítés, nem kérés.
 *
 * A MAI-Image-2.7 / Flash opció CSAK a kép-a-képből generálás alapkérését
 * használja (nincs maszk, minőség, méret, második kép): a kamera rögzítése
 * ezen az úton nem garantált. A régi tárolt MAI-azonosítók a megjelenítésben
 * a „korábbi" névre esnek.
 */
export type RenderModelId = 'gpt-image-2' | 'mai-image-2.7' | 'mai-image-2.7-flash' | 'flux-2-flex';

export interface RenderModelOption {
  id: RenderModelId;
  label: string;
  shortLabel: string;
  description: string;
  /** Fix egységár (USD/kép) — ha nincs, a költség a GPT-Image minőség-táblából számolódik. */
  usdPerImage?: number;
}

export const RENDER_MODEL_OPTIONS: RenderModelOption[] = [
  {
    id: 'gpt-image-2',
    label: 'GPT-Image 2',
    shortLabel: 'GPT-Image 2',
    description: 'Microsoft Foundry · a minőségtől függő ár · maszkos kamera-rögzítés',
  },
  {
    id: 'mai-image-2.7-flash',
    label: 'MAI-Image 2.7 Flash',
    shortLabel: 'MAI Flash',
    description: 'Microsoft Foundry · ~$0,01/kép · nincs maszk, minőség és méret — a kamera nincs rögzítve',
    usdPerImage: 0.01,
  },
  {
    id: 'mai-image-2.7',
    label: 'MAI-Image 2.7',
    shortLabel: 'MAI 2.7',
    description: 'Microsoft Foundry · ~$0,035/kép · nincs maszk, minőség és méret — a kamera nincs rögzítve',
    usdPerImage: 0.035,
  },
  {
    id: 'flux-2-flex',
    label: 'FLUX.2 [flex]',
    shortLabel: 'FLUX flex',
    description: 'Black Forest Labs · ~$0,05/MP · nincs maszk — a kamera nincs rögzítve · guidance csúszka',
  },
];

/**
 * ═══ A KÉPGENERÁLÁS MINŐSÉGE ═══
 *
 * A gpt-image-2 `quality` mezője. A `medium` az alapértelmezett (eddig is ezt
 * küldte a szerver, csak a felület nem engedte váltani), a `low` pedig nagyjából
 * tizedáron ad vázlatot — ezért teszteléshez, iterációhoz hasznos.
 *
 * ★ EGY HELYEN ÉL ★: a szerver ugyanezt a két értéket normalizálja
 * (`server/imageQuality.ts`), az árat pedig a `tokenCost.ts` táblájából
 * számolja — a felület felirata és a levont összeg nem tud széttartani.
 */
export type RenderQualityId = 'low' | 'medium';

export interface RenderQualityOption {
  id: RenderQualityId;
  /** A `quality` mező értéke az API felé. */
  quality: OpenAiImageQuality;
  label: string;
  description: string;
}

export const DEFAULT_RENDER_QUALITY: RenderQualityId = 'medium';

export const RENDER_QUALITY_OPTIONS: RenderQualityOption[] = [
  {
    id: 'low',
    quality: 'low',
    label: 'Low',
    description: 'Legolcsóbb — vázlat, kompozíció-ellenőrzés',
  },
  {
    id: 'medium',
    quality: 'medium',
    label: 'Medium',
    description: 'Alapértelmezett — a mostani minőség',
  },
];

/** Megjelenítési név azokhoz a helyekhez, ahol a deployment-sztring kerülne ki. */
export const RENDER_MODEL_DISPLAY_NAME = 'GPT-Image 2';

/**
 * Bármilyen tárolt modell-azonosítót emberi névre képez.
 *
 * Az előzményekben `mai-image-2.7-flash`, `MAI-Image-2.7-Flash` (a
 * KORÁBBI generátor) vagy egyedi deployment-név is szerepelhet. A régi
 * MAI-rendereket meg kell különböztetni: azokat nem a jelenlegi modell
 * készítette, és maszk sem volt bennük — hazugság lenne „GPT-Image 2"-t
 * írni föléjük.
 */
export function formatRenderModelName(raw?: string | null): string {
  const value = (raw || '').trim();
  if (!value) return RENDER_MODEL_DISPLAY_NAME;
  if (/^mai-image-2\.7-flash$/i.test(value)) return 'MAI-Image 2.7 Flash';
  if (/^flux[-_ .]?2[-_ .]?flex$/i.test(value)) return 'FLUX.2 [flex]';
  if (/^mai-image-2\.7$/i.test(value)) return 'MAI-Image 2.7';
  if (/mai[-_ ]?image|mai[-_ ]?2\.?7/i.test(value)) return 'MAI-Image 2.7 Flash (korábbi)';
  return RENDER_MODEL_DISPLAY_NAME;
}

export interface RenderFidelityMeasurement {
  /** 0–100 él-alapú geometriahűség a forráshoz képest */
  score: number;
  grade: 'excellent' | 'good' | 'fair' | 'poor';
  preservedPercent: number;
  novelPercent: number;
  weakestQuadrant?: string;
  quadrantScores?: Record<string, number>;
  measuredAt: number;
}

export interface RenderVersionEntry {
  id: string;
  version: number;
  image: AttachedImage;
  promptUsed: string;
  model: string;
  /** A TÉNYLEGESEN kiszolgáló URL — a tartalék-végpont így látható. */
  targetUrl?: string | null;
  createdAt: number;
  isRevision: boolean;
  feedbackNote?: string;
  fidelityPercent?: number;
  appliedStrength?: number | null;
  appliedSeed?: number | null;
  appliedSize?: string | null;
  appliedQuality?: string | null;
  /** Régi GPT-korszaki mező — a MAI-nál mindig üres, a régi mentésekben tárolódhat. */
  qualityTier?: string;
  estimatedCostUsd?: number | null;
  /**
   * ═══ A KERET MÉRÉSE — KÉRT → KÜLDÖTT → VISSZAKAPOTT ═══
   *
   * A kameraeltolódás bizonyítható kiváltója az eltérő keret: a szolgáltató
   * leírása szerint az eltérő képarány újrarendezést indít. Az `appliedSize`
   * a TÉNYLEGESEN kiküldött méret (rács-tartalék után), a `requestedSize` a
   * kért, az `outputWidth/Height` pedig a visszakapott kép valódi mérete.
   */
  requestedSize?: string | null;
  outputWidth?: number | null;
  outputHeight?: number | null;
  sizeFallbackUsed?: boolean;
  fidelity?: RenderFidelityMeasurement | null;
  /**
   * A render utáni geometriai kapu mérése. Üres, ha a kép geometriája
   * mérhetően rendben van. Ha ki van töltve, ez a MEGNEVEZETT eltérés
   * (horizont, függőlegesek, képarány vagy térbeli méretarány).
   *
   * Ez NEM hibaüzenet a felhasználónak: a kapu CSAK mér és jelez;
   * automatikus újragenerálás nincs.
   */
  selfCheckNote?: string;
  /** Strukturált színmérés (CIEDE2000 medián és legrosszabb folt). */
  colorDeltaE?: { median: number; worst: number } | null;
  /**
   * ★ A GENERÁLÁS ELŐTTI FIGYELMEZTETÉSEK ★
   *
   * A felhasználó: „a képek minősége GENERÁLÁS ELŐTT dől el". Ezeket a
   * szerver MÉG A RENDER ELŐTT megmondja — nem utólag, egy lázmérővel:
   *
   *   • a bemenet kisebb, mint a kimenet → a modell KITALÁL
   *   • a kimenet túl a modell plafonján → csendben átméreteződik
   *   • a képarány eltér → a modell NYÚJT
   *   • csak 1 referencia → a halvány részleteket a prior rajzolja
   */
  renderPlanWarnings?: string[];
}

export interface RenderGenerationState {
  status: 'idle' | 'generating' | 'completed' | 'error';
  startedAt?: number;
  finishedAt?: number;
  model?: string;
  /** A TÉNYLEGESEN kiszolgáló URL — a tartalék-végpont így látható. */
  targetUrl?: string | null;
  promptUsed?: string;
  promptLength?: number;
  mode?: 'edits' | 'generations';
  attachedImageName?: string;
  isRevision?: boolean;
  error?: string;
  missingConfig?: boolean;
  fidelityPercent?: number;
  appliedStrength?: number | null;
  appliedSeed?: number | null;
  appliedSize?: string | null;
  appliedQuality?: string | null;
  /** Régi GPT-korszaki mező — a MAI-nál mindig üres, a régi mentésekben tárolódhat. */
  qualityTier?: string;
  estimatedCostUsd?: number | null;
  /** A kért kimeneti méret / a ténylegesen kiküldött / a visszakapott pixelméret. */
  requestedSize?: string | null;
  outputWidth?: number | null;
  outputHeight?: number | null;
  sizeFallbackUsed?: boolean;
  droppedFidelityFields?: string[];
  fidelity?: RenderFidelityMeasurement | null;
  /**
   * A TÉNYLEGES prompt, amit a modell kapott — a szerver-oldali rétegekkel
   * (hűség-előtag, geometriai szerződés, szerkezeti rács, checklist) együtt.
   *
   * Miért kell: a felület eddig a KLIENS promptját mutatta, ami ezeket a
   * rétegeket NEM tartalmazza. Pedig a legfontosabb geometriai kötések pont
   * ott vannak — a felhasználó tehát soha nem látta, mit kap a modell.
   */
  effectivePrompt?: string;
  /**
   * A böngészőben MÉRT szerkezeti rács, amivel a render készült.
   *
   * Miért kell eltárolni: eddig kiszámoltuk, elküldtük a szervernek, és
   * ELDOBTUK. Pedig ez a prompt egyik legfontosabb rétege — a
   * prompt-előnézet csak így tudja megmutatni, mi kerül be valójában.
   *
   * Típus: a `StructuralBrief`, de `unknown`-ként tároljuk, hogy ez a
   * típusfájl ne függjön a mérő modultól (az a böngészőhöz kötött).
   */
  structuralBrief?: unknown;
  /** A geometriai kapu megnevezett eltérése; üres, ha minden rendben. */
  selfCheckNote?: string;
  /** Strukturált színmérés (CIEDE2000 medián és legrosszabb folt). */
  colorDeltaE?: { median: number; worst: number } | null;
  /**
   * ★ A GENERÁLÁS ELŐTTI FIGYELMEZTETÉSEK ★
   *
   * A felhasználó: „a képek minősége GENERÁLÁS ELŐTT dől el". Ezeket a
   * szerver MÉG A RENDER ELŐTT megmondja — nem utólag, egy lázmérővel:
   *
   *   • a bemenet kisebb, mint a kimenet → a modell KITALÁL
   *   • a kimenet túl a modell plafonján → csendben átméreteződik
   *   • a képarány eltér → a modell NYÚJT
   *   • csak 1 referencia → a halvány részleteket a prior rajzolja
   */
  renderPlanWarnings?: string[];
}

/**
 * ★ PONTOSÍTÁSI LÉPÉS — A RENDER ELŐTTI BIZONYTALANSÁG ADATAI ★
 *
 * MIÉRT VAN EZ: az elemző AI a saját, EGYETLEN válaszában jelzi, hol nem
 * tudja eldönteni a képről az anyagot/színt/világítást. A felhasználó
 * kattintással válaszol, a válasz pedig a render-prompt végére kerül.
 *
 * MIÉRT ITT (és nem külön fájlban): a `ChatMessage` perzisztált mezője ez,
 * a projekt-visszatöltés spreadel menti — így nincs migráció, a régi
 * mentésekben `undefined` = „nincs pontosítás”, ami pontosan a régi
 * viselkedés.
 */
export type ClarificationType = 'szin' | 'anyag' | 'vilagitas' | 'egyeb';

/** Normalizált (0…1) befoglaló téglalap a teljes képhez viszonyítva. */
export interface ClarificationRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ClarificationOption {
  id: string;
  cimke: string;
  /** Színopció HEX-kódja (nagybetűs, #RRGGBB). */
  hex?: string;
}

export interface ClarificationQuestion {
  id: string;
  /** Emberi objektummegnevezés — ez kerül a promptba is. */
  megnevezes: string;
  kerdes: string;
  tipus: ClarificationType;
  /** Miért kérdezzük — a felhasználó bizalmához. */
  ok: string;
  /**
   * Opcionális: ha a modell érvénytelen téglalapot adott, itt nincs mező,
   * és a kártya kivágás NÉLKÜL kérdez (a kérdés nem vész el).
   */
  terulet?: ClarificationRegion;
  opciok: ClarificationOption[];
}

/**
 * Felületi fény (finish) a felhasználó által megadott anyaghoz.
 * A `nem-tudom` azt jelenti: nem írunk elő semmit, marad az elemzés javaslata.
 */
export type MaterialFinish = 'matt' | 'selyem' | 'fenyes' | 'nem-tudom';

/**
 * Felhasználói anyagminta.
 *
 * ★ MIÉRT NEM A NYERS KÉP MEGY A GENERÁTORHOZ ★
 * A mérés szerint a több referenciakép a generátort COMBINE módba váltja:
 * tárgyak átrakva, színek keverve, kamera szabadon. Ezért a minta HELYBEN
 * (canvasen) szín- és anyag-adattá alakul, és csak ez az adat kerül a
 * promptba. A kis előnézet a felhasználónak és a historynak kell.
 */
export interface MaterialSample {
  /** Kicsinyített JPEG data URL (max 192 px) — csak előnézet/history. */
  dataUrl: string;
  /** A minta domináns színe (HEX). */
  dominantHex: string;
  /** Emberi színnév a domináns HEX-ből. */
  colorName: string;
  /** Másodlagos színek (max 3), ha a minta több tónusú. */
  paletteHex: string[];
  width: number;
  height: number;
}

export interface MaterialSpec {
  surface: string;
  colorHex?: string;
  colorName?: string;
  materialText?: string;
  finish?: MaterialFinish;
  sampleHex?: string;
  samplePalette?: string[];
}

export interface ClarificationAnswer {
  optionId?: string;
  hex?: string;
  /**
   * Szabad szöveges felülírás. Ha van, ELSŐBBSÉGET élvez az AI-opcióval
   * szemben — a felhasználó szava a döntő.
   */
  customText?: string;
  /** Felhasználói anyagminta (helyben feldolgozva). */
  materialSample?: MaterialSample;
  /** Felületi fény, ha a felhasználó megadja. */
  finish?: MaterialFinish;
}

export type ClarificationAnswers = Record<string, ClarificationAnswer>;

export interface ClarificationState {
  status: 'pending' | 'answered' | 'skipped';
  questions: ClarificationQuestion[];
  answers: ClarificationAnswers;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text?: string;
  thoughts?: string;
  image?: AttachedImage;
  model: ArchVizModelId;
  thinkingLevel: ThinkingDepth;
  confirmedModel?: ArchVizModelId | string;
  confirmedThinkingLevel?: ThinkingDepth;
  appliedThinkingConfig?: AppliedThinkingConfig;
  createdAt: number;
  isError?: boolean;
  errorStatus?: number;
  errorRawStatus?: string;
  apiKeyHint?: string;
  keyLabel?: string;
  isStreaming?: boolean;
  isRevision?: boolean;
  revisionFeedback?: string;
  usage?: TokenUsageStats;
  telemetry?: AnalysisTelemetry;
  renderGeneration?: RenderGenerationState;
  comparisonResult?: ComparisonAnalysisResult;
  comparisonGeneratedImage?: AttachedImage;
  renderHistory?: RenderVersionEntry[];
  selectedLightingPreset?: LightingPresetId | null;
  /** ★ Render előtti pontosítás állapota (opcionális — régi mentésnél nincs). */
  clarification?: ClarificationState;
}
