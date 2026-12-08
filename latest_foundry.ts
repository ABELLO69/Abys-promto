import {
  fidelityFieldKeys,
  normalizeFidelityOptions,
  planFidelityDowngrade,
  type FidelityRequestOptions,
  type NormalizedFidelityOptions,
} from './fidelityControl.ts';
import {
  findSendableOutputSize,
  isSendableOutputSize,
  GPT_IMAGE_2_LIMITS,
} from '../src/utils/renderPlan.ts';

/**
 * ★ A PROJEKT EGYETLEN KÉPGENERÁTORA: Microsoft Foundry GPT-IMAGE-2 ★
 *
 * ═══ MIÉRT VÁLTOTTUNK (2026-11-26, MÉRVE) ═══
 *
 * Eddig a `MAI-Image-2.7-Flash` deployment futott. Az a modell a wire-en
 * NEM fogad `mask`/`quality` mezőt, és a gyakorlatban elmozdította a
 * kamerát: a render 5,45%-kal beljebb lépett, a halvány részleteket
 * (kapcsoló, fogantyú) pedig a priorjából rajzolta újjá.
 *
 * A mérés szerint ez NEM prompt-kérdés: 3490 és 1060 karakteres prompt is
 * 0,000%-os keret-eltérést adott — a tiltószöveg nem hat a kamerára. A
 * megoldás STRUKTURÁLIS: a GPT-Image-2 érti a `mask` mezőt, és a maszk
 * ÁTLÁTSZATLAN részét a bemenetből hozza. Ahol a szerkezet védett, a
 * modell fizikailag nem tud elmozdulni: a rögzített pixel nem illeszkedne.
 *
 * A régi tárolt azonosítókat (`MAI-Image-2.7`, `mai-image-2.7-flash`)
 * továbbra is elfogadjuk, de mindet erre az egyetlen modellre képezzük le.
 */
export type MaiRenderModelId = 'mai-image-2.7' | 'mai-image-2.7-flash';
export type RenderModelOptionId = 'gpt-image-2' | MaiRenderModelId | 'flux-2-flex';

/**
 * ★ KÉT ÚTVONAL, KÉT SZERZŐDÉS ★
 *
 * - `gpt-image-2`: maszk (kamera-rögzítés), quality, size, a második
 *   referenciakép (vonalrajz) — a megszokott, mért út.
 * - MAI-Image-2.7 / Flash: a dokumentáció szerint CSAK `model`, `prompt` és
 *   `image` mezőt fogad (multipart, `/mai/v1/images/edits`). Ezért ezen az
 *   úton nincs maszk, quality, size, és nincs második kép sem. A kamera
 *   rögzítése ilyenkor nem garantált — ezt a felület jelzi.
 */
export function isMaiRenderModel(model: unknown): model is MaiRenderModelId {
  const id = normalizeRenderModelId(model);
  return id === 'mai-image-2.7' || id === 'mai-image-2.7-flash';
}

/** FLUX.2 [flex]: a Black Forest Labs útvonal (`fluxImage.ts`), nem a Foundry GPT/MAI útvonal. */
export function isFluxRenderModel(model: unknown): boolean {
  return normalizeRenderModelId(model) === 'flux-2-flex';
}

/** Egy képre jutó közzétett ár (USD): Flash ~$10/1000, 2.7 ~$35/1000. */
export const MAI_RENDER_COST_USD: Record<MaiRenderModelId, number> = {
  'mai-image-2.7': 0.035,
  'mai-image-2.7-flash': 0.01,
};

/** Deployment-névfeloldás MAI-hoz: saját env kulcs, majd az általános MAI kulcs, végül az alapnév. */
const MAI_DEPLOYMENT_SPEC: Record<MaiRenderModelId, { envKeys: string[]; fallback: string }> = {
  'mai-image-2.7': { envKeys: ['MAI_IMAGE_2_7_DEPLOYMENT'], fallback: 'MAI-Image-2.7' },
  'mai-image-2.7-flash': {
    envKeys: ['MAI_IMAGE_2_7_FLASH_DEPLOYMENT', 'MAI_IMAGE_DEPLOYMENT'],
    fallback: 'MAI-Image-2.7-Flash',
  },
};

export interface FoundryImageConfig {
  endpoint: string;
  apiKey: string;
  deployment: string;
  requestedModel: RenderModelOptionId;
  configured: boolean;
  endpointHost?: string;
}

/**
 * ★ A DEPLOYMENT NEVE — EZ MUTAT A MODELLRE ★
 *
 * A Foundry-n a deployment neve lehet tetszőleges, de ha nem tartalmazza a
 * modell nevét, a modell-őr nem tudja megkülönböztetni a régi MAI-tól.
 * Ezért az alapérték a modell neve: `gpt-image-2`. A `.env`-ben élő
 * `AZURE_FOUNDRY_DEPLOYMENT` ezt felülírja — ha ott még a régi
 * `MAI-Image-2.7-Flash` áll, a render SZÁNDÉKOSAN leáll (lásd
 * `findRenderModelConflict`): maszk nélkül a kamera csendben elmozdulna.
 */
export const DEFAULT_FOUNDRY_IMAGE_DEPLOYMENT = 'gpt-image-2';
export const DEFAULT_FOUNDRY_API_VERSION = '2025-04-01-preview';

/**
 * A kért modell azonosító normalizálása. A régi MAI-neveket is elfogadjuk
 * (localStorage-ban és a korábbi előzményekben megmaradt értékek), de mindig
 * az egyetlen létező modellre képzünk le.
 */
export function normalizeRenderModelId(raw?: unknown): RenderModelOptionId {
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (/^mai[-_ ]?image[-_ ]?2\.?7[-_ ]?flash$/.test(value)) return 'mai-image-2.7-flash';
  if (/^mai[-_ ]?image[-_ ]?2\.?7$/.test(value)) return 'mai-image-2.7';
  if (/^flux[-_ .]?2[-_ .]?flex$/.test(value)) return 'flux-2-flex';
  return 'gpt-image-2';
}

/**
 * ★ MODELL-ŐR (2026-11-26) — VÉGE A CSENDES MODELLCSERÉNEK ★
 *
 * A deployment KIZÁRÓLAG a környezeti változókból jön
 * (`resolveFoundryImageConfig`). A GPT-Image-2 + maszk út CSAK akkor
 * működik, ha a Foundry-n tényleg a gpt-image-2 fut: a `mask`, a
 * `quality` és a `size` mezőt a MAI-Image család nem ismeri (400), a régi
 * MAI-deployment viszont CSENDBEN kiszolgálna — maszk nélkül, elmozduló
 * kamerával, miközben a felület végig „GPT-Image 2"-t ír.
 *
 * A szabály: ha a felhasználó GPT-Image-2-t kér, a kérés NEM mehet ismert
 * MAI-/más generátor-deploymenthez — HIBA legyen, ne csendes csere. Az
 * egyedi deployment-nevek (pl. „archviz-photo" — mögötte lehet gpt-image-2)
 * továbbra is engedélyezve vannak; a tényleges modell a felületen látszik.
 */
const KNOWN_NON_GPT_IMAGE_MODEL_PATTERN =
  /mai[-_ ]?image|mai[-_ ]?2\.?7|dall[-_ ]?e|flux|pollinations|stable[-_ ]?diffusion|imagen|sdxl/i;

export function findRenderModelConflict(
  deployment: string | null | undefined,
  requestedModel: unknown
): string | null {
  const dep = (deployment || '').trim();
  if (normalizeRenderModelId(requestedModel) !== 'gpt-image-2') return null;
  if (!dep) return null;
  if (KNOWN_NON_GPT_IMAGE_MODEL_PATTERN.test(dep)) {
    return (
      `MODELLÜTKÖZÉS: a szerveren beállított deployment „${dep}" — ez NEM a ` +
      `kért GPT-Image 2. Állítsd az AZURE_FOUNDRY_DEPLOYMENT (vagy a ` +
      `MAI_IMAGE_DEPLOYMENT) értékét „gpt-image-2"-re, vagy töröld a régi ` +
      `változót — addig a render leáll, hogy ne készüljön kép a rossz modelltől.`
    );
  }
  return null;
}

function pickFirstNonEmpty(
  env: Record<string, string | undefined>,
  dotEnv: Record<string, string>,
  keys: string[]
): string {
  for (const key of keys) {
    const fromEnv = env[key];
    if (typeof fromEnv === 'string' && fromEnv.trim()) {
      return fromEnv.trim();
    }
    const fromDotEnv = dotEnv[key];
    if (typeof fromDotEnv === 'string' && fromDotEnv.trim()) {
      return fromDotEnv.trim();
    }
  }
  return '';
}

function isUrlLike(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

/**
 * Csak a nyilvánvalóan hibás deployment-neveket dobja el: URL-t, szóközt,
 * perjelet. Modellneveket NEM szűr — a deployment neve nem feltétlenül
 * egyezik a modell nevével (pl. `archviz-photo` egy MAI-deployment is lehet).
 */
function isInvalidDeploymentName(value: string): boolean {
  const trimmed = value.trim();
  return isUrlLike(trimmed) || /[\\/\s]/.test(trimmed);
}

function pickFirstFoundryImageDeployment(
  env: Record<string, string | undefined>,
  dotEnv: Record<string, string>,
  keys: string[]
): string {
  for (const key of keys) {
    const fromEnv = env[key];
    if (typeof fromEnv === 'string' && fromEnv.trim() && !isInvalidDeploymentName(fromEnv)) {
      return fromEnv.trim();
    }
    const fromDotEnv = dotEnv[key];
    if (
      typeof fromDotEnv === 'string' &&
      fromDotEnv.trim() &&
      !isInvalidDeploymentName(fromDotEnv)
    ) {
      return fromDotEnv.trim();
    }
  }
  return '';
}

export function resolveFoundryImageConfig(
  env: Record<string, string | undefined>,
  dotEnv: Record<string, string> = {},
  requestedModelRaw?: unknown
): FoundryImageConfig {
  const requestedModel = normalizeRenderModelId(requestedModelRaw);
  const maiDeployment = isMaiRenderModel(requestedModel)
    ? pickFirstNonEmpty(env, dotEnv, MAI_DEPLOYMENT_SPEC[requestedModel].envKeys) ||
      MAI_DEPLOYMENT_SPEC[requestedModel].fallback
    : null;

  let endpoint = pickFirstNonEmpty(env, dotEnv, [
    'AZURE_FOUNDRY_ENDPOINT',
    'MICROSOFT_FOUNDRY_ENDPOINT',
    'FOUNDRY_ENDPOINT',
    'MAI_IMAGE_ENDPOINT',
    'AZURE_AI_FOUNDRY_ENDPOINT',
    'AZURE_OPENAI_IMAGE_ENDPOINT',
    'AZURE_OPENAI_ENDPOINT',
  ]);

  if (!endpoint) {
    const urlFromDeploymentVar = pickFirstNonEmpty(env, dotEnv, [
      'AZURE_FOUNDRY_DEPLOYMENT',
      'MICROSOFT_FOUNDRY_DEPLOYMENT',
      'FOUNDRY_DEPLOYMENT',
      'MAI_IMAGE_DEPLOYMENT',
    ]);
    if (isUrlLike(urlFromDeploymentVar)) {
      endpoint = urlFromDeploymentVar;
    }
  }

  const apiKey = pickFirstNonEmpty(env, dotEnv, [
    'AZURE_FOUNDRY_API_KEY',
    'MICROSOFT_FOUNDRY_API_KEY',
    'FOUNDRY_API_KEY',
    'MAI_IMAGE_API_KEY',
    'AZURE_AI_FOUNDRY_API_KEY',
    'AZURE_OPENAI_IMAGE_API_KEY',
    'AZURE_OPENAI_API_KEY',
  ]);

  const deployment =
    maiDeployment ??
    (pickFirstFoundryImageDeployment(env, dotEnv, [
      'AZURE_FOUNDRY_DEPLOYMENT',
      'AZURE_FOUNDRY_MODEL',
      'MICROSOFT_FOUNDRY_DEPLOYMENT',
      'FOUNDRY_DEPLOYMENT',
      'MAI_IMAGE_DEPLOYMENT',
      'MAI_IMAGE_MODEL',
      'AZURE_AI_FOUNDRY_DEPLOYMENT',
      'AZURE_OPENAI_IMAGE_DEPLOYMENT',
      'AZURE_OPENAI_DEPLOYMENT',
    ]) || DEFAULT_FOUNDRY_IMAGE_DEPLOYMENT);

  let endpointHost: string | undefined;
  if (endpoint) {
    try {
      endpointHost = new URL(endpoint).host;
    } catch {
      endpointHost = undefined;
    }
  }

  return {
    endpoint,
    apiKey,
    deployment,
    requestedModel,
    configured: Boolean(endpoint && apiKey),
    endpointHost,
  };
}

export function resolveOrderedFoundryConfigs(
  env: Record<string, string | undefined>,
  dotEnv: Record<string, string> = {},
  requestedModelRaw?: unknown
): FoundryImageConfig[] {
  const config = resolveFoundryImageConfig(env, dotEnv, requestedModelRaw);
  return config.configured ? [config] : [];
}

export function buildFoundryTargetUrl(
  rawEndpoint: string,
  deployment: string,
  hasInputImage: boolean
): string {
  const trimmed = rawEndpoint.trim();
  const parsed = new URL(trimmed);
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  const search = parsed.search || '';
  const desiredAction = hasInputImage ? 'edits' : 'generations';

  if (/\/mai\/v\d+\/images\/(generations|edits)$/i.test(cleanPath)) {
    const updatedPath = cleanPath.replace(/\/(generations|edits)$/i, `/${desiredAction}`);
    return `${parsed.origin}${updatedPath}${search}`;
  }

  if (/\/mai\/v\d+\/images$/i.test(cleanPath)) {
    return `${parsed.origin}${cleanPath}/${desiredAction}${search}`;
  }

  if (/\/mai\/v\d+$/i.test(cleanPath)) {
    return `${parsed.origin}${cleanPath}/images/${desiredAction}${search}`;
  }

  if (/\/openai\/deployments\/[^/]+\/images\/(generations|edits)$/i.test(cleanPath)) {
    const updatedPath = cleanPath
      .replace(/\/openai\/deployments\/[^/]+/i, `/openai/deployments/${encodeURIComponent(deployment)}`)
      .replace(/\/(generations|edits)$/i, `/${desiredAction}`);
    const sp = new URLSearchParams(parsed.search);
    if (!sp.has('api-version')) {
      sp.set('api-version', '2025-04-01-preview');
    }
    const qs = sp.toString();
    return `${parsed.origin}${updatedPath}${qs ? `?${qs}` : ''}`;
  }

  if (/\/openai\/deployments\/[^/]+$/i.test(cleanPath)) {
    const updatedPath = cleanPath.replace(
      /\/openai\/deployments\/[^/]+$/i,
      `/openai/deployments/${encodeURIComponent(deployment)}`
    );
    const sp = new URLSearchParams(parsed.search);
    if (!sp.has('api-version')) {
      sp.set('api-version', '2025-04-01-preview');
    }
    const qs = sp.toString();
    return `${parsed.origin}${updatedPath}/images/${desiredAction}${qs ? `?${qs}` : ''}`;
  }

  if (/\/openai\/v\d+\/images\/(generations|edits)$/i.test(cleanPath)) {
    const updatedPath = cleanPath.replace(/\/(generations|edits)$/i, `/${desiredAction}`);
    return `${parsed.origin}${updatedPath}${search}`;
  }

  if (/\/openai\/v\d+\/images$/i.test(cleanPath)) {
    return `${parsed.origin}${cleanPath}/${desiredAction}${search}`;
  }

  if (/\/openai\/v\d+$/i.test(cleanPath) || /^\/v1$/i.test(cleanPath)) {
    return `${parsed.origin}${cleanPath}/images/${desiredAction}${search}`;
  }

  if (/^\/v1\/images\/(generations|edits)$/i.test(cleanPath)) {
    const updatedPath = cleanPath.replace(/\/(generations|edits)$/i, `/${desiredAction}`);
    return `${parsed.origin}${updatedPath}${search}`;
  }

  if (/^\/v1\/images$/i.test(cleanPath)) {
    return `${parsed.origin}${cleanPath}/${desiredAction}${search}`;
  }

  if (
    /\/models\/[^/]+$/i.test(cleanPath) ||
    /\/api\/projects\//i.test(cleanPath) ||
    parsed.hostname.endsWith('.services.ai.azure.com') ||
    parsed.hostname.endsWith('.openai.azure.com') ||
    parsed.hostname.endsWith('.cognitiveservices.azure.com')
  ) {
    return buildAzureDeploymentUrl(parsed.origin, deployment, desiredAction, parsed.search);
  }

  if (!cleanPath || cleanPath === '') {
    return buildAzureDeploymentUrl(parsed.origin, deployment, desiredAction, parsed.search);
  }

  return `${parsed.origin}${cleanPath}/images/${desiredAction}${search}`;
}

/**
 * Az Azure OpenAI / Foundry deployment-hatókörű képi útvonala.
 *
 * A gpt-image-2 az OpenAI-kompatibilis végpontot használja:
 *   {origin}/openai/deployments/{deployment}/images/{generations|edits}?api-version=...
 *
 * A korábbi `/mai/v1/images/...` út a MAI-Image család sajátja volt, ezért
 * gpt-image-2 deployment esetén 404-et adott.
 */
function buildAzureDeploymentUrl(
  origin: string,
  deployment: string,
  action: 'generations' | 'edits',
  rawSearch: string
): string {
  const sp = new URLSearchParams(rawSearch || '');
  if (!sp.has('api-version')) {
    sp.set('api-version', DEFAULT_FOUNDRY_API_VERSION);
  }
  const qs = sp.toString();
  const dep = encodeURIComponent(deployment.trim() || DEFAULT_FOUNDRY_IMAGE_DEPLOYMENT);
  return `${origin}/openai/deployments/${dep}/images/${action}${qs ? `?${qs}` : ''}`;
}

export function buildFoundryCandidateUrls(
  rawEndpoint: string,
  deployment: string,
  hasInputImage: boolean
): string[] {
  const primaryUrl = buildFoundryTargetUrl(rawEndpoint, deployment, hasInputImage);
  const candidates: string[] = [primaryUrl];

  try {
    const parsed = new URL(rawEndpoint.trim());
    const desiredAction = hasInputImage ? 'edits' : 'generations';
    const isAzureHost =
      parsed.hostname.endsWith('.services.ai.azure.com') ||
      parsed.hostname.endsWith('.openai.azure.com') ||
      parsed.hostname.endsWith('.cognitiveservices.azure.com');

    if (isAzureHost) {
      // A deployment-hatókörű útvonal az elsődleges (`buildFoundryTargetUrl`).
      // A `/openai/v1/images/...` tartalék arra az esetre kell, ha az erőforrás
      // a projekt-szintű, api-version nélküli végpontot várja.
      const extraUrls = [`${parsed.origin}/openai/v1/images/${desiredAction}`];

      for (const url of extraUrls) {
        if (!candidates.includes(url)) {
          candidates.push(url);
        }
      }
    }
  } catch {
    // Ignore URL parsing issues for non-standard URLs
  }

  return candidates;
}

export function buildFoundryAuthHeaders(
  apiKey: string,
  preferBearer = false
): Record<string, string> {
  const trimmed = apiKey.trim();
  const looksLikeJwt = /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(trimmed);
  if (preferBearer || looksLikeJwt) {
    return { Authorization: `Bearer ${trimmed}` };
  }
  return { 'api-key': trimmed };
}

export function detectImageMimeFromBase64(b64: string, headerMime = ''): string {
  const clean = b64.trim();
  if (clean.startsWith('/9j/')) return 'image/jpeg';
  if (clean.startsWith('iVBOR')) return 'image/png';
  if (clean.startsWith('UklGR')) return 'image/webp';
  if (headerMime.startsWith('image/')) {
    return headerMime.split(';')[0].trim();
  }
  return 'image/png';
}

export function extractImageFromFoundryJson(
  payload: unknown
): { base64?: string; url?: string } {
  if (!payload || typeof payload !== 'object') {
    return {};
  }
  const obj = payload as Record<string, unknown>;

  if (Array.isArray(obj.data) && obj.data.length > 0) {
    const first = obj.data[0] as Record<string, unknown> | undefined;
    if (first && typeof first === 'object') {
      if (typeof first.b64_json === 'string' && first.b64_json.trim()) {
        return { base64: first.b64_json.trim() };
      }
      if (typeof first.base64 === 'string' && first.base64.trim()) {
        return { base64: first.base64.trim() };
      }
      if (typeof first.image === 'string' && first.image.trim()) {
        return { base64: first.image.trim() };
      }
      if (typeof first.url === 'string' && first.url.trim()) {
        return { url: first.url.trim() };
      }
    }
  }

  if (typeof obj.b64_json === 'string' && obj.b64_json.trim()) {
    return { base64: obj.b64_json.trim() };
  }

  if (typeof obj.image === 'string' && obj.image.trim()) {
    return { base64: obj.image.trim() };
  }

  if (obj.result && typeof obj.result === 'object') {
    const resObj = obj.result as Record<string, unknown>;
    if (typeof resObj.image === 'string' && resObj.image.trim()) {
      return { base64: resObj.image.trim() };
    }
    if (typeof resObj.b64_json === 'string' && resObj.b64_json.trim()) {
      return { base64: resObj.b64_json.trim() };
    }
  }

  return {};
}

function parseFoundryErrorText(status: number, rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return `Microsoft Foundry HTTP ${status} hiba.`;
  }
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { message?: string; code?: string } | string;
      message?: string;
      detail?: string;
    };
    if (parsed.error && typeof parsed.error === 'object' && parsed.error.message) {
      return `Microsoft Foundry (${status}): ${parsed.error.message}`;
    }
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      return `Microsoft Foundry (${status}): ${parsed.error}`;
    }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return `Microsoft Foundry (${status}): ${parsed.message}`;
    }
    if (typeof parsed.detail === 'string' && parsed.detail.trim()) {
      return `Microsoft Foundry (${status}): ${parsed.detail}`;
    }
  } catch {
    // Plain text error body
  }
  return `Microsoft Foundry (${status}): ${trimmed.slice(0, 400)}`;
}

export interface FoundryInputImage {
  base64: string;
  mimeType: string;
  name?: string;
  /**
   * ★ A KÉP SZEREPE — EZ HIÁNYZOTT A TÖBB KÉPES ÚTVONALON.
   *
   * A MAI-Image-2.7 **1–5 referenciaképet** fogad, és a dokumentáció
   * szerint több képet KOMBINÁL. Eddig a `resolveOrderedRenderInputs`
   * a `images[]` tömböt szerepek NÉLKÜL, nyers sorrendben adta tovább:
   * a modell nem tudta, melyik a jelenet, melyik a szerkezet, és
   * melyik a részlet-kivágás.
   *
   * A szerep a PROMPTBAN is megjelenik (`describeReferenceRoles`), mert
   * a modell a szöveget és a képet együtt értelmezi — a puszta sorrend
   * nem elég.
   */
  role?: 'scene' | 'structure' | 'detail' | 'geometry';
  /** A szerep emberi leírása — ez megy a promptba. */
  roleLabel?: string;
}

function cleanBase64Payload(raw: string): string {
  const trimmed = raw.trim();
  const idx = trimmed.indexOf(',');
  return idx >= 0 ? trimmed.slice(idx + 1).trim() : trimmed;
}

export function normalizeFoundryInputImages(
  image?: FoundryInputImage,
  images?: FoundryInputImage[]
): FoundryInputImage[] {
  const candidates =
    Array.isArray(images) && images.length > 0
      ? images
      : image
        ? [image]
        : [];
  return candidates
    .filter(
      (item): item is FoundryInputImage =>
        Boolean(item && typeof item.base64 === 'string' && cleanBase64Payload(item.base64).length > 0)
    )
    .map((item) => ({
      ...item,
      base64: cleanBase64Payload(item.base64),
      mimeType: item.mimeType || 'image/jpeg',
    }));
}

export function resolveOrderedRenderInputs(params: {
  image?: FoundryInputImage;
  images?: FoundryInputImage[];
  latestRender?: FoundryInputImage;
  originalImage?: FoundryInputImage;
  isRevision?: boolean;
}): {
  images: FoundryInputImage[];
  isRevision: boolean;
  hasGeometryReference: boolean;
} {
  const hasLatestRender = Boolean(
    params.latestRender &&
      typeof params.latestRender.base64 === 'string' &&
      cleanBase64Payload(params.latestRender.base64).length > 0
  );
  const hasOriginalImage = Boolean(
    params.originalImage &&
      typeof params.originalImage.base64 === 'string' &&
      cleanBase64Payload(params.originalImage.base64).length > 0
  );

  const isRevision = Boolean(params.isRevision || hasLatestRender);

  if (isRevision && hasLatestRender && params.latestRender) {
    // MANDATORY ORDER ON REVISION:
    // Image 1 (index 0): latestRender (photorealistic base to edit)
    // Image 2 (index 1): originalImage (strictly geometric reference — never copy raw 3D textures/lighting)
    const ordered: FoundryInputImage[] = [
      {
        base64: cleanBase64Payload(params.latestRender.base64),
        mimeType: params.latestRender.mimeType || 'image/jpeg',
        name: '01-latest-render-to-edit.jpg',
      },
    ];

    // Csak akkor adjuk hozzá a geometriai referenciát, ha AZ MÁS KÉP.
    // Ha a hívó ugyanazt a base64-et küldi latestRender-ként és
    // originalImage-ként, a második példány nem referencia — hanem
    // duplikált súly, ami a másolás felé húzza a modellt.
    const latestPayload = cleanBase64Payload(params.latestRender.base64);
    const originalPayload = hasOriginalImage
      ? cleanBase64Payload(params.originalImage!.base64)
      : '';
    if (originalPayload && originalPayload !== latestPayload) {
      ordered.push({
        base64: originalPayload,
        mimeType: params.originalImage!.mimeType || 'image/jpeg',
        name: '02-original-geometry-reference.jpg',
      });
    }

    /**
     * ★ A REVÍZIÓ IS KAP RÉSZLET-KIVÁGÁST ★
     *
     * A revízió eddig csak a legutóbbi render + eredeti párost kapta — a
     * kivágásokat a kliens legyártotta, majd a kérés ELDOBTA. Pedig a
     * „egyszer ilyen, egyszer olyat" éppen a revíziókon csapódik le: a
     * halvány részleteket minden új körben újra kitalálja a modell.
     *
     * A kivágások `detail` szereppel a TÖBBI UTÁN kerülnek (a modell
     * számára a kép-sorszám a hivatkozás). A `hasGeometryReference` a
     * hozzáadás ELŐTT készül: a kivágás NEM geometriai referencia.
     * Összesen legfeljebb 5 kép mehet (MAI-korlát).
     */
    const hasGeometryReference = ordered.length > 1;
    const detailSlots = Math.max(0, 5 - ordered.length);
    const seenDetail = new Set(ordered.map((i) => i.base64));
    const details = normalizeFoundryInputImages(undefined, params.images)
      .filter((img) => img.role === 'detail' && !seenDetail.has(img.base64))
      .slice(0, detailSlots);
    for (const d of details) {
      seenDetail.add(d.base64);
      ordered.push(d);
    }

    return {
      images: ordered,
      isRevision: true,
      hasGeometryReference,
    };
  }

  if (Array.isArray(params.images) && params.images.length > 0) {
    const normalized = normalizeFoundryInputImages(undefined, params.images);

    /**
     * ★ SZEREPKÖRÖK — A TÖBB KÉPES ÚTVONAL HELYES KEZELÉSE ★
     *
     * EDDIG: a `images[]` tömböt a sorrendjében adtuk tovább, szerepek
     * nélkül. A MAI-Image-2.7 öt referenciát fogad, és a dokumentáció
     * szerint KOMBINÁL — de nem tudja, melyik kép mit jelent.
     *
     * MOST: a szerep (`scene` / `structure` / `detail` / `geometry`)
     * megmarad, a promotba is bekerül, és a sorrend determinisztikus:
     *   1. scene      — a teljes jelenet (a fő bemenet)
     *   2. structure  — a szerkezet (élek) — a geometria horgonya
     *   3. detail…    — a kivágások, a kitalálás ellen
     *
     * Az AZONOS képeket továbbra is eldobjuk: két azonos példány
     * kétszeres képsúly, és a modell a másolást hangsúlyozza.
     */
    const ROLE_ORDER: Record<string, number> = {
      scene: 0,
      geometry: 1,
      structure: 2,
      detail: 3,
    };
    /**
     * ★ A SZEREP MÁR A NORMALIZÁLÁSBAN MEGMARAD ★
     *
     * Korábban itt egy index-alapú `.map` illesztette vissza a szerepeket
     * a `params.images[idx]`-ből. A `normalizeFoundryInputImages` viszont
     * ELŐBB szűr (üres base64 → kidobva), így az indexek ELCSÚSZHATTAK:
     * üres első elemnél a 2. kép szerepét az 1. kapta. MÉRVE:
     * [üres(role:detail), B(role:scene)] → B megkapta a 'detail' szerepet.
     *
     * A `normalizeFoundryInputImages` `{...item}` szórással másol, tehát a
     * szerep MAGÁTÓL átmegy — a visszaillesztés nemhogy felesleges volt,
     * hanem adatrongáló. A szerep forrása maga az elem.
     */
    const seen = new Set<string>();
    const deduped = normalized
      .filter((img) => {
        if (seen.has(img.base64)) return false;
        seen.add(img.base64);
        return true;
      })
      .sort(
        (a, b) =>
          (ROLE_ORDER[a.role ?? 'detail'] ?? 9) - (ROLE_ORDER[b.role ?? 'detail'] ?? 9)
      );

    return {
      images: deduped,
      isRevision: Boolean(params.isRevision && deduped.length >= 2),
      hasGeometryReference: deduped.some(
        (img) => img.role === 'geometry' || img.role === 'structure'
      ),
    };
  }

  const singleCandidate = params.originalImage ?? params.image;
  const normalized = normalizeFoundryInputImages(singleCandidate);

  // ═══ SOSEM KÜLDJÜK UGYANAZT A KÉPET KÉTSZER ═══
  //
  // KORÁBBAN: az első körben a generátor ugyanazt a képet kapta
  // 1. (konvertálandó) és 2. (geometriai referencia) szerepben, „hogy a
  // prompt kétszintű kötést tudjon adni". Ez HIBÁS volt, és mérhető kárt
  // okozott:
  //
  //  • A kép-attribúció súlyozott: két példány = kétszeres súly. A modell
  //    nem „referenciaként" olvasta a másodikat, hanem a MÁSOLATOT kezdte
  //    utánozni — a kimenet az eredeti helyett a bemenet másolata lett.
  //  • A prompt azt állította, hogy a 2. kép egy MÁSIK kép („geometriai
  //    referencia"), miközben bájtra ugyanaz. Ez a modell számára
  //    önellentmondás: nem tud két különböző szerepet két azonos képre
  //    osztani, ezért a szerepek összemosódnak.
  //  • Csupasz tükrözési kísérletnél a kimenet a bemenetre „kollapszál",
  //    és a modell a legkisebb ellenállás irányába lép: kisebb változtatást
  //    csinál, de a KERETET (a csíkokat is!) hűségesebben átmásolja.
  //
  // A helyes viselkedés: EGY kép, EGY szerep. A geometriai kötést nem a
  // második példány adja, hanem a mért szerződés (renderGeometryContract)
  // és a szerkezeti rács — számokkal, nem ismételt pixelekkel.
  if (normalized.length >= 1) {
    return {
      images: normalized.length === 1
        ? [{ ...normalized[0], name: '01-source-to-convert.jpg' }]
        : normalized,
      isRevision: false,
      hasGeometryReference: normalized.length >= 2,
    };
  }

  return {
    images: normalized,
    isRevision: false,
    hasGeometryReference: false,
  };
}

export function buildFoundryRevisionPrompt(
  prompt: string,
  hasGeometryReference: boolean
): string {
  const trimmed = prompt.trim();
  if (!trimmed) return '';
  if (!hasGeometryReference) {
    return `[SEBÉSZI REVÍZIÓ — 1. KÉP SZERKESZTÉSE] Az 1. kép a szerkesztendő fotorealisztikus alap. Módosítsd rajta kizárólag a kért részletet, az 1. kép minden más részletét, fényét, árnyékát és anyagát érintetlenül megőrizve:\n\n${trimmed}`;
  }
  return `[SEBÉSZI REVÍZIÓ — KÉTSZINTŰ REFERENCIA] KÖTELEZŐ KÉPSZEREPEK: Az 1. kép (01-latest-render-to-edit) a szerkesztendő fotorealisztikus alap — kizárólag ezen végezd el az alábbi célzott módosítást, minden más jól sikerült részletet, fotorealisztikus anyagot, fényt, tükröződést és kameraállást változatlanul megtartva. A 2. kép (02-original-geometry-reference) kizárólag geometriai, méret- és elrendezési referencia; a 2. kép nyers 3D/CAD textúráit, rajzos éleit vagy világítását maradéktalanul figyelmen kívül hagyva tartsd meg az 1. kép fotorealisztikus minőségét.\n\n${trimmed}`;
}


/**
 * GENERÁLÁS ELŐTTI ÖNELLENŐRZÉS (0 Ft)
 *
 * A képgenerátorok jellemző hibája, hogy a hosszú promptból a végére már nem
 * figyel. A megoldás ingyenes: a prompt végére egy rövid, számozott
 * ellenőrzőlistát teszünk, amit a modell a rajzolás előtt végigvesz. Ez a
 * "tervezz, aztán rajzolj" sorrendet kényszeríti ki — ugyanaz a token,
 * sokkal fegyelmezettebb kimenet.
 *
 * Csak akkor kerül be, ha van mért szerkezet (structuralNote), különben
 * felesleges zaj lenne.
 */
/**
 * ═══ RAJZOLÁS ELŐTTI ELLENŐRZŐLISTA — A PROMPT LEGVÉGÉN ═══
 *
 * ═══ MIÉRT EZ A LEGFONTOSABB HELY ═══
 *
 * A modellek a prompt ELEJÉT és VÉGÉT jegyzik meg legjobban, a közepét
 * felejtik el. Ez a checklist a legvégén van — itt kell megismételni
 * a legkritikusabb geometriai kötést, nem új információt bevinni.
 *
 * ═══ A 3. PONTOT KIVETTEM — MÉRTEN KÁROS VOLT ═══
 *
 * A régi szöveg ez volt:
 *
 *     „3. A felületi színek a fenti HEX-értékek legyenek."
 *
 * Csakhogy a HEX-paletta MÁR NINCS a promptban: a server.ts saját
 * mérése szerint a szín-kötés RONTOTT a színen —
 *
 *     ÉTK   szerződéssel ΔE 27.19  |  kontroll 24.57
 *     ELŐSZ szerződéssel ΔE 25.06  |  kontroll 21.07
 *
 * — ezért kivették, és helyette a kimenet színstatisztikáját állítják
 * vissza (colorRestore.ts: ΔE 27 → 12 és 25 → 9). A checklist viszont
 * TOVÁBBRA IS hivatkozott „a fenti HEX-értékekre", amik nem léteznek —
 * vagyis a legfontosabb helyen adott egy instrukciót arra, hogy a modell
 * keressen valamit, ami nincs ott. Ez a „kitalált tartalom" egyik
 * bizonyított forrása.
 *
 * ═══ AMI BEKERÜLT: A KERET ÉS A KAMERA ═══
 *
 * A geometriai szerződés most már MÉRT keretet is ad („A KERET MÉRT:
 * W×H px, képarány ..."). A checklistben ezt megismételjük, mert ez a
 * leggyakoribb hibaforrás: a modell „szebben bekomponál", és közben
 * kijjebb lép — pontosan ez volt a KONYHA2 valódi hibája (1.5%-os
 * kizoomolás).
 */
export function buildPreGenerationChecklist(hasStructuralBrief: boolean): string {
  if (!hasStructuralBrief) return '';
  return [
    '[RAJZOLÁS ELŐTT — VÉGEZD VÉGIG]',
    '1. A fenti szerkezeti rács minden osztása ugyanabban a pozícióban jelenik meg a kimeneten.',
    /**
     * A darabszám önmagában NEM elég. A felhasználó renderjén a két
     * függőleges fogantyúból két vízszintes pöcök lett, egymás ALATT a
     * helyett, hogy egymás MELLETT lettek volna — a darabszám stimmelt.
     * Ezért a forma, az irány és az elrendezés is kell.
     */
    '2. Darabszám ÉS forma: az ablak, ajtó, fugavonal, lámpa és a bútorelemek ' +
      'száma, VALAMINT a fogantyúk/kilincsek/kapcsolók alakja, mérete, iránya és ' +
      'egymáshoz képesti elrendezése pontosan a forrás szerinti. ' +
      'A fogantyúk irányát a forrás dönti el (vízszintes ÉS függőleges is ' +
      'lehet, akár ugyanazon a bútoron) — ne egységesítsd őket, ne forgasd el.',
    '3. Ne kerüljön a képre olyan tárgy vagy osztóvonal, ami a szerkezeti rácsban nincs benne.',
    '4. Csak ezután rajzolj — a geometria rögzített, kizárólag az anyag, a szín és a fény változik.',
  ].join('\n');
}


/**
 * ★ KÉP-DIMENZIÓ FEJLÉC-OLVASÁS (2026-11-25) ★
 *
 * Ha a kérésből hiányzik a forrás mérete, a méretet a REFERENCIAKÉP
 * fejlécéből nyerjük — így a kérés SOSEM megy ki használható méret nélkül
 * (méret nélkül a modell a sajátját választja = a kimenet VÁLTOZÓ, ez
 * volt az „egyszer ilyen, néha nem" hiba).
 */
export function readImageDimensions(
  buffer: Buffer,
  mimeType?: string | null
): { width: number; height: number } | null {
  const mime = (mimeType || '').toLowerCase();
  // PNG: IHDR az első chunk — szélesség/magasság a 16. bájtnál.
  if (
    buffer.length >= 24 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  }
  // JPEG: marker-keresés az első SOF blokkig.
  if (buffer.length >= 9 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buffer.length) {
      if (buffer[i] !== 0xff) break;
      const marker = buffer[i + 1];
      if (marker === 0xff) { i += 1; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const len = buffer.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: buffer.readUInt16BE(i + 5), width: buffer.readUInt16BE(i + 7) };
      }
      if (len < 2) break;
      i += 2 + len;
    }
    return null;
  }
  // WebP (RIFF/WEBP): VP8X / VP8L / VP8.
  if (
    buffer.length >= 30 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const fourcc = buffer.toString('ascii', 12, 16);
    if (fourcc === 'VP8X') {
      return { width: 1 + buffer.readUIntLE(24, 3), height: 1 + buffer.readUIntLE(27, 3) };
    }
    if (fourcc === 'VP8L') {
      const bits = buffer.readUInt32LE(21);
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
    }
    if (fourcc === 'VP8 ') {
      return {
        width: buffer.readUInt16LE(26) & 0x3fff,
        height: buffer.readUInt16LE(28) & 0x3fff,
      };
    }
    return null;
  }
  if (mime.includes('png') || mime.includes('jpeg') || mime.includes('webp')) return null;
  return null;
}

/**
 * ★ KÜLDHETŐ MÉRET-STRING — A 400-ZAL SZEMBEN (2026-11-26) ★
 *
 * A gpt-image-2 a `size` mezőt CSAK a saját szabályai szerint fogadja el:
 * 16-os rács, ≤3840 px oldal, ≤3:1 arány, 655 360 … 8 294 400 px.
 *
 * Ha a hívó ennek ellentmondó méretet ad (kliens, régi terv, kézi érték),
 * itt a legközelebbi KÜLDHETŐ méretre javítjuk — a képarány megtartásával.
 * Így a render nem hal el egy kerekítési hibán, és a méret sem vész el
 * csendben (méret nélkül a modell a sajátját választja = változó kimenet).
 */
function ensureSendableSize(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = /^(\d+)\s*[x×]\s*(\d+)$/.exec(raw.trim());
  if (!m) return null;
  const w = Number(m[1]);
  const h = Number(m[2]);
  if (!(w > 0) || !(h > 0)) return null;
  if (isSendableOutputSize(w, h, GPT_IMAGE_2_LIMITS)) return `${w}x${h}`;
  /**
   * ★ ELŐBB RÁCSPONTOSÍTÁS, CSAK AZTÁN ÚJRATERVEZÉS (2026-11-26) ★
   *
   * MÉRT HIBA: a 1600×851 forrás-méretet a kereső 1504×800-ra vitte
   * (0,02%-kal jobb arány), pedig a terv 1600×848-at ad — a form tehát
   * MÁST küldött, mint amiről a figyelmeztetések szóltak. A 16-os
   * kerekítés pontosan a terv méretét adja vissza, ezért ez az első lépés.
   */
  const GRID = GPT_IMAGE_2_LIMITS.sizeGrid;
  const gridW = Math.round(w / GRID) * GRID;
  const gridH = Math.round(h / GRID) * GRID;
  if (isSendableOutputSize(gridW, gridH, GPT_IMAGE_2_LIMITS)) return `${gridW}x${gridH}`;
  // Ha így sem küldhető (pl. a pixelminimum alatt van), a közös kereső dönt —
  // a KÉRT területet célozva, hogy ne nőjön a felbontás indokolatlanul.
  const snapped = findSendableOutputSize(w / h, GPT_IMAGE_2_LIMITS, w * h);
  return snapped ? `${snapped.width}x${snapped.height}` : null;
}

export function buildFoundryEditFormData(params: {
  deployment: string;
  prompt: string;
  images: FoundryInputImage[];
  imageFieldName?: 'image' | 'image[]';
  fidelity?: NormalizedFidelityOptions | null;
  mask?: FoundryInputImage | null;
  /** Ha a deployment ismeri a negatív promptot, itt adjuk át. */
  negativePrompt?: string | null;
  /**
   * Kimeneti minőség. Ha nincs megadva, a mezőt NEM küldjük el — akkor az
   * Azure a drága `high` alapértéket használja.
   */
  quality?: string | null;
  /** Kimeneti méret, pl. "1456x1024". A hűségvezérlés mérete felülírja. */
  size?: string | null;
}): FormData {
  const { deployment, prompt, images, imageFieldName = 'image', fidelity, mask } = params;
  const formData = new (globalThis as unknown as { FormData: typeof FormData }).FormData();
  formData.append('model', deployment);
  formData.append('prompt', prompt);
  /**
   * ★ GPT-IMAGE-2 — A WIRE FORM (2026-11-26) ★
   *
   * A Foundry `/openai/deployments/{deployment}/images/edits` végpont a
   * GPT képcsalád mezőit várja: `model`, `prompt`, `image` (max 16),
   * `mask`, `size`, `quality`, `output_format`.
   *
   * A modell-őr (`assertRenderModelSupported`) miatt MAI vagy más nem-GPT
   * deployment ide nem is ér el — 400-zal leáll korábban. Ezért itt NINCS
   * modellfüggő elágazás: egy form, egy igazság.
   */
  const negativePrompt = params.negativePrompt?.trim();
  if (negativePrompt) formData.append('negative_prompt', negativePrompt);
  const quality = params.quality?.trim();
  if (quality) formData.append('quality', quality);
  /**
   * ═══ PNG KIMENET — A JPEG TÖMÖRÍTÉS VOLT A HOMÁLY EGYIK OKA ═══
   *
   * Eddig NEM kértünk kimeneti formátumot. A gpt-image-2 alapértelmezése
   * JPEG — vagyis a modell PNG-je helyett eleve tömörített JPEG-et
   * kaptunk, és a tömörítés lágyítja az éleket.
   *
   * MÉRVE: egy 1136×800-as, `high` minőségű render 122 KB volt. Egy
   * ilyen méretű PNG ~900 KB–1,5 MB. A 122 KB tehát erős JPEG-tömörítés.
   *
   * A felhasználó kérése: „tűéles fotó". A JPEG ezt a lépésben rontja —
   * a szerver oldalon, mielőtt bármit látnánk. PNG-vel nincs ilyen
   * veszteség, és a fájlméret itt nem szempont.
   *
   */
  formData.append('output_format', 'png');
  const effectiveSize = fidelity?.size || params.size?.trim() || null;
  if (fidelity) {
    if (fidelity.strength !== null) formData.append('strength', String(fidelity.strength));
    if (fidelity.seed !== null) formData.append('seed', String(fidelity.seed));
  }
  /**
   * ★ A MÉRET — MINDIG A MODELL SZABÁLYAI SZERINT (2026-11-26) ★
   *
   * A gpt-image-2 `size` mezője CSAK így érvényes: hosszabb oldal
   * ≤ 3840 px, mindkét oldal 16 többszöröse, arány ≤ 3:1, pixelmennyiség
   * 655 360 … 8 294 400. Ha a hívó (a terv vagy a kliens) ellentmondó
   * méretet ad, itt a legközelebbi KÜLDHETŐ méretre javítjuk — a képarány
   * megtartásával.
   *
   * Két rossz végletet kerülünk el egyszerre: a 400-at (nem küldhető
   * méret) ÉS a méret eldobását (méret nélkül a modell a sajátját
   * választja = változó kimenet).
   */
  let sendableSize = ensureSendableSize(effectiveSize);
  if (!sendableSize) {
    // Nincs értelmezhető terv-méret: a referencia valódi mérete a forrás.
    for (const img of images) {
      try {
        const clean = img.base64.includes(',')
          ? img.base64.slice(img.base64.indexOf(',') + 1)
          : img.base64;
        const dims = readImageDimensions(Buffer.from(clean, 'base64'), img.mimeType);
        if (dims && dims.width > 0 && dims.height > 0) {
          sendableSize = ensureSendableSize(`${dims.width}x${dims.height}`);
          break;
        }
      } catch {
        // rossz base64/fejléc — a következő képet próbáljuk
      }
    }
  }
  if (sendableSize) formData.append('size', sendableSize);
  // ★ CSAK AZ ELSŐ KÉP MEGY (GPT-Image 2 űrlap): a második referencia nem kerül a kérésbe.
  images.slice(0, 1).forEach((img, idx) => {
    const cleanBase64 = img.base64.includes(',')
      ? img.base64.slice(img.base64.indexOf(',') + 1)
      : img.base64;
    const imageBuffer = Buffer.from(cleanBase64, 'base64');
    const mimeType = img.mimeType || 'image/jpeg';
    const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
    const fileName = img.name?.trim() || `reference-${idx + 1}.${ext}`;
    const imageBlob = new Blob([imageBuffer], { type: mimeType });
    formData.append(imageFieldName, imageBlob, fileName);
  });

  return formData;
}

/**
 * ★ MAI-ÚTVONAL — SZÁNDÉKOSAN SZŰK KÉRÉS ★
 *
 * Forráskép van → multipart `POST /mai/v1/images/edits`, egyetlen `image`
 * mezővel. Nincs forráskép → JSON `POST /mai/v1/images/generations`.
 * Maszk, quality, size és második kép NEM kerül a kérésbe.
 */
async function generateMaiRender(params: {
  config: FoundryImageConfig;
  prompt: string;
  images: FoundryInputImage[];
  mask?: FoundryInputImage | null;
  quality?: string | null;
  size?: string | null;
  abortSignal?: AbortSignal;
}) {
  const { config, prompt, images, abortSignal } = params;
  const origin = new URL(config.endpoint.trim()).origin;
  const headers = buildFoundryAuthHeaders(config.apiKey);
  const primary = images[0];

  const dropped: string[] = [];
  if (params.mask) dropped.push('mask');
  if (params.quality) dropped.push('quality');
  if (params.size) dropped.push('size');
  if (images.length > 1) dropped.push('second-image');

  let res: Response;
  let targetUrl: string;
  if (primary) {
    targetUrl = `${origin}/mai/v1/images/edits`;
    const raw = cleanBase64Payload(primary.base64);
    const form = new FormData();
    form.append('model', config.deployment);
    form.append('prompt', prompt);
    form.append(
      'image',
      new Blob([Buffer.from(raw, 'base64')], { type: primary.mimeType || 'image/png' }),
      primary.name || 'source.png'
    );
    res = await fetch(targetUrl, { method: 'POST', headers, body: form, signal: abortSignal });
  } else {
    targetUrl = `${origin}/mai/v1/images/generations`;
    res = await fetch(targetUrl, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: config.deployment, prompt }),
      signal: abortSignal,
    });
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw Object.assign(new Error(parseFoundryErrorText(res.status, errText)), {
      status: res.status,
    });
  }

  const extracted = extractImageFromFoundryJson(await res.json());
  if (!extracted.base64) {
    throw new Error('A MAI-Image válasza nem tartalmazott képet.');
  }
  const mimeType = detectImageMimeFromBase64(extracted.base64, 'image/png');
  const dims = readImageDimensions(Buffer.from(extracted.base64, 'base64'), mimeType);

  return {
    dataUrl: `data:${mimeType};base64,${extracted.base64}`,
    mimeType,
    model: config.deployment,
    targetUrl,
    appliedFidelity: normalizeFidelityOptions(null),
    droppedFidelityFields: dropped,
    requestedSize: null,
    sentSize: null,
    sizeFallbackUsed: false,
    outputWidth: dims?.width ?? null,
    outputHeight: dims?.height ?? null,
  };
}

export async function generateFoundryRender(params: {
  config: FoundryImageConfig;
  prompt: string;
  image?: FoundryInputImage;
  images?: FoundryInputImage[];
  abortSignal?: AbortSignal;
  fidelity?: FidelityRequestOptions | null;
  mask?: FoundryInputImage | null;
  /**
   * Negatív prompt — ingyenes kiegészítés azoknál a deploymenteknél, amelyek
   * ismerik. Ha nem támogatott, a hívás automatikusan visszalép nélküle.
   */
  negativePrompt?: string | null;
  /**
   * Kimeneti minőség (`low` / `medium` / `high`). Ha nincs megadva, a mező
   * nem megy el, és az Azure a drága `high` alapértéket használja.
   */
  quality?: string | null;
  /** Kimeneti méret, pl. "1456x1024". */
  size?: string | null;
}): Promise<{
  dataUrl: string;
  mimeType: string;
  model: string;
  targetUrl: string;
  appliedFidelity: NormalizedFidelityOptions;
  droppedFidelityFields: string[];
  /**
   * ═══ ★ A KERET MÉRÉSE — KÉRT vs. KÜLDÖTT vs. VISSZAKAPOTT (2026-11-25) ★ ═══
   *
   * A felhasználó panasza: „a végeredmény képben elcsúszik a kamera". A
   * szolgáltató leírása szerint a MAI újrarendezi a jelenetet, ha a kért
   * kimenet képaránya eltér a bemenetétől. Ezért a keretnek NEM elég a
   * kérés: a lánc két ponton mégis eltérhet tőle —
   *
   *   1. a rács-tartalék (400 után 1600×851 → 1600×848 = 0,35%);
   *   2. a modell maga (a visszakapott kép mérete nem a kért méret).
   *
   * Eddig EGYIK sem volt látható: a válasz `appliedFidelity.size` mezője a
   * KÉRT méretet adta vissza akkor is, ha a rácson más ment ki. A
   * felhasználó így nem tudhatta, melyik ág futott. Ezek a mezők ezt a
   * három számot adják vissza — mérés, nem javítás.
   */
  requestedSize: string | null;
  /** A ténylegesen kiküldött méret (rács-tartalék után). */
  sentSize: string | null;
  /** Igaz, ha a pontos méretet a deployment elutasította, és rácsra igazítottunk. */
  sizeFallbackUsed: boolean;
  /** A visszakapott kép tényleges szélessége (px) — ha kiolvasható. */
  outputWidth: number | null;
  /** A visszakapott kép tényleges magassága (px) — ha kiolvasható. */
  outputHeight: number | null;
}> {
  const { config, prompt, image, images, abortSignal, mask, negativePrompt } = params;
  if (isMaiRenderModel(config.requestedModel)) {
    return generateMaiRender({
      config,
      prompt,
      images: normalizeFoundryInputImages(image, images),
      mask,
      quality: params.quality?.trim() || null,
      size: params.size?.trim() || null,
      abortSignal,
    });
  }
  const quality = params.quality?.trim() || null;
  const requestedSize = params.size?.trim() || null;
  /** A sikeres kísérletnél ténylegesen kiküldött méret — a válaszhoz. */
  let finalSentSize: string | null = requestedSize;
  let sizeFallbackUsedAny = false;
  // A modellnevet átadjuk, hogy a `strength`/`seed` csak azoknál a
  // modelleknél menjen ki, amelyek ismerik őket (a gpt-image-2 nem).
  // Enélkül minden render egy felesleges 400-as kört futott.
  let fidelity = normalizeFidelityOptions(
    params.fidelity
      ? {
          ...params.fidelity,
          model: params.fidelity.model ?? config.deployment,
        }
      : null
  );
  const droppedFidelityFields: string[] = [];
  const inputImages = normalizeFoundryInputImages(image, images);
  const hasInputImage = inputImages.length > 0;
  const candidateUrls = buildFoundryCandidateUrls(config.endpoint, config.deployment, hasInputImage);

  let targetUrl = candidateUrls[0];
  let response: globalThis.Response | undefined;
  let lastErrorStatus = 0;
  let lastErrText = '';

  for (let urlIdx = 0; urlIdx < candidateUrls.length; urlIdx++) {
    targetUrl = candidateUrls[urlIdx];
    const sendAttempt = async (opts: {
      preferBearer: boolean;
      imageFieldName: 'image' | 'image[]';
      omitModelField: boolean;
      sendNegativePrompt: boolean;
      /** false = a quality mezőt kihagyjuk (ha a deployment nem ismeri) */
      sendQuality: boolean;
    }): Promise<globalThis.Response> => {
      const { preferBearer, imageFieldName, omitModelField, sendNegativePrompt, sendQuality } = opts;
      const authHeaders = buildFoundryAuthHeaders(config.apiKey, preferBearer);
      const activeNegativePrompt = sendNegativePrompt ? negativePrompt : null;

      if (hasInputImage) {
        /**
         * ★ A TARTALÉK-MÉRET ELSŐBBSÉGE (2026-11-25) ★
         *
         * A `buildFoundryEditFormData` a `fidelity.size`-t részesíti előnyben
         * a `size` paraméterrel szemben. Vagyis a rács-tartalék `sendSize`-je
         * CSENDBEN ELVESZETT: a második kísérlet ugyanazt a (400-zal
         * elutasított) méretet küldte volna újra — a tartalék csak a
         * naplóban létezett. Most a szándékosan beállított méret megy ki.
         */
        const attemptFidelity =
          sendSize && sendSize !== fidelity.size ? { ...fidelity, size: sendSize } : fidelity;
        const formData = buildFoundryEditFormData({
          deployment: config.deployment,
          prompt,
          images: inputImages,
          imageFieldName,
          fidelity: attemptFidelity,
          mask: mask ?? null,
          negativePrompt: activeNegativePrompt,
          quality: sendQuality ? quality : null,
          size: sendSize,
        });
        /**
         * ★ AZ ELDOBOTT MASZK NEM HALLGATÓDIK EL (2026-11-26) ★
         *
         * A `buildFoundryEditFormData` a 400-as kockázat miatt eldobhatja a
         * maszkot (nem PNG, ≥4 MB, vagy eltérő méret). A render ilyenkor
         * maszk NÉLKÜL fut — ezt a válasz `droppedFidelityFields` listája
         * kimondja, hogy a felület figyelmeztethesse a felhasználót.
         */
        if (mask && !formData.get('mask') && !droppedFidelityFields.includes('mask')) {
          droppedFidelityFields.push('mask');
        }
        if (omitModelField) {
          formData.delete('model');
        }
        /**
         * ★ A TÉNYLEGESEN KIKÜLDÖTT MÉRET — AZ ŰRLAPBÓL VISSZAOLVASVA ★
         *
         * A `buildFoundryEditFormData` a korlátokon kívüli méretet maga is
         * újra tudja tervezni (a referencia fejlécéből, ha nincs méret). Ha a
         * válaszban a KÉRT méretet jelentenénk, pont azt a fajta hazugságot
         * ismételnénk meg, ami miatt a kameraeltolódás nyoma láthatatlan
         * volt. Ezért a méret onnan jön, ami tényleg a kérésbe került.
         */
        const wireSizeField = formData.get('size');
        wireSize = typeof wireSizeField === 'string' ? wireSizeField : null;

        return fetch(targetUrl, {
          method: 'POST',
          headers: authHeaders,
          body: formData as unknown as BodyInit,
          signal: abortSignal,
        });
      }

      const jsonPayload: Record<string, string> = omitModelField
        ? { prompt }
        : { model: config.deployment, prompt };
      if (fidelity.strength !== null) jsonPayload.strength = String(fidelity.strength);
      if (fidelity.seed !== null) jsonPayload.seed = String(fidelity.seed);
      const jsonSize = sendSize || fidelity.size || requestedSize;
      if (jsonSize) jsonPayload.size = jsonSize;
      if (quality && sendQuality) jsonPayload.quality = quality;
      // PNG kimenet — lásd a multipart ág kommentjét (JPEG-tömörítés).
      jsonPayload.output_format = 'png';
      if (activeNegativePrompt?.trim()) jsonPayload.negative_prompt = activeNegativePrompt.trim();

      return fetch(targetUrl, {
        method: 'POST',
        headers: {
          ...authHeaders,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(jsonPayload),
        signal: abortSignal,
      });
    };

    let usedBearer = false;
    let imageFieldName: 'image' | 'image[]' = 'image';
    let omitModelField = false;
    /**
     * ★ MÉRET-TARTALÉK — HA A MODELL MÉGIS ELUTASÍTJA A PONTOS MÉRETET ★
     *
     * A MAI-nak a pontos forrásméret megy ki (1600×851), mert így a kért
     * képarány PONTOSAN a bemeneté — nincs újrarendezés, nincs kamera-
     * eltolódás. Ha a deployment MÉGIS elutasítja (400), a kérés nem hal
     * meg: a méretet a 16-os rácsra igazítjuk, és EGYSZER újrapróbáljuk.
     * A sikertelen kérés nem kerül pénzbe, a felhasználó pedig nem marad
     * render nélkül.
     */
    let sendSize = requestedSize;
    let sizeFallbackUsed = false;
    /** A ténylegesen az űrlapba került méret (a re-tervezés után). */
    let wireSize: string | null = requestedSize;
    // A negatív prompt ingyenes, de nem minden deployment ismeri. Először
    // elküldjük, és ha a modell 400-zal elutasítja, automatikusan eldobjuk.
    let sendNegativePrompt = Boolean(negativePrompt?.trim());
    // A `quality` mező nem minden deploymentnél támogatott. Először elküldjük,
    // és ha az API 400-zal elutasítja, automatikusan eldobjuk — így a
    // költségcsökkentés soha nem blokkolja a rendert.
    let sendQuality = Boolean(quality);

    let attemptRes = await sendAttempt({
      preferBearer: usedBearer,
      imageFieldName,
      omitModelField,
      sendNegativePrompt,
      sendQuality,
    });
    if (attemptRes.status === 401 && !('Authorization' in buildFoundryAuthHeaders(config.apiKey, false))) {
      // Fallback once with Authorization: Bearer in case the gateway expects Bearer token
      usedBearer = true;
      attemptRes = await sendAttempt({
        preferBearer: usedBearer,
        imageFieldName,
        omitModelField,
        sendNegativePrompt,
        sendQuality,
      });
    }

    let errText = '';
    for (let retry = 0; retry < 4 && !attemptRes.ok; retry++) {
      errText = await attemptRes.text().catch(() => errText);
      if (attemptRes.status !== 400) break;

      let adjusted = false;
      if (
        imageFieldName === 'image' &&
        inputImages.length > 1 &&
        /image\[\]|array|multiple|duplicate/i.test(errText)
      ) {
        imageFieldName = 'image[]';
        adjusted = true;
      } else if (
        !omitModelField &&
        /\/openai\/deployments\//i.test(targetUrl) &&
        /\bmodel\b/i.test(errText)
      ) {
        omitModelField = true;
        adjusted = true;
      }

      // A `quality` mező nem minden deploymentnél létezik. Ha az API név
      // szerint elutasítja, eldobjuk — a render így is lefut (drágábban).
      if (!adjusted && sendQuality && /quality/i.test(errText)) {
        sendQuality = false;
        droppedFidelityFields.push('quality');
        adjusted = true;
      }

      if (!adjusted && sendNegativePrompt && /negative|prompt/i.test(errText)) {
        sendNegativePrompt = false;
        droppedFidelityFields.push('negative_prompt');
        adjusted = true;
      }

      if (
        !adjusted &&
        !sizeFallbackUsed &&
        hasInputImage &&
        sendSize &&
        /width|height|dimension|resolution|\bsize\b/i.test(errText)
      ) {
        const sizeMatch = /^(\d+)\s*[x×]\s*(\d+)$/.exec(sendSize.trim());
        if (sizeMatch) {
          const snapped = findSendableOutputSize(Number(sizeMatch[1]) / Number(sizeMatch[2]));
          if (snapped && `${snapped.width}x${snapped.height}` !== sendSize) {
            const nextSize = `${snapped.width}x${snapped.height}`;
            /**
             * ★ EZ A SOR EDDIG ELFEDETT HIBA VOLT ★
             *
             * A rácsra igazítás 0,1–0,4%-kal megváltoztatja a kért képarányt.
             * A szolgáltató leírása szerint az eltérő képarány ÚJRARENDEZÉST
             * (kameraeltolódást) indít — vagyis ez a „jelentéktelen" kerekítés
             * pont az a lépés, ami a felhasználó által látott csúszást okozza.
             * Eddig csak ez a naplósor jelezte, a válasz pedig továbbra is a
             * KÉRT méretet adta vissza. Most a válasz `appliedSize` mezője a
             * ténylegest adja, és a felület kiírja a keret három állapotát.
             */
            const before = /^(\d+)\s*[x×]\s*(\d+)$/.exec(sendSize.trim());
            const after = `${snapped.width}×${snapped.height}`;
            const deviation = before
              ? Math.abs(
                  (snapped.width / snapped.height - Number(before[1]) / Number(before[2])) /
                    (Number(before[1]) / Number(before[2]))
                ) * 100
              : null;
            console.warn(
              `[Foundry Render] a pontos méretet (${sendSize}) a deployment elutasította — ` +
                `rácsra igazítva: ${after}` +
                (deviation !== null
                  ? ` · a kért képarány ${deviation.toFixed(3)}%-kal módosul ★ ez újrarendezést (kameraeltolódást) válthat ki`
                  : '')
            );
            sendSize = nextSize;
            sizeFallbackUsed = true;
            adjusted = true;
          }
        }
      }

      if (!adjusted) {
        // Ha a deployment nem támogatja a strength/seed/size mezőket,
        // fokozatosan elhagyjuk őket, hogy a render ne hasaljon el.
        const downgrade = planFidelityDowngrade(errText, fidelity);
        if (downgrade) {
          fidelity = downgrade.next;
          if (downgrade.dropped) droppedFidelityFields.push(downgrade.dropped);
          adjusted = true;
        }
      }

      if (!adjusted) break;
      attemptRes = await sendAttempt({
        preferBearer: usedBearer,
        imageFieldName,
        omitModelField,
        sendNegativePrompt,
        sendQuality,
      });
    }

    if (attemptRes.ok) {
      response = attemptRes;
      finalSentSize = wireSize ?? sendSize;
      sizeFallbackUsedAny = sizeFallbackUsed;
      break;
    }

    if (!errText) {
      errText = await attemptRes.text().catch(() => '');
    }

    lastErrorStatus = attemptRes.status;
    lastErrText = errText;

    // Only try alternate Foundry routes when the current route returned 404 (route/deployment not found)
    if (attemptRes.status !== 404 || urlIdx === candidateUrls.length - 1 || abortSignal?.aborted) {
      throw Object.assign(new Error(parseFoundryErrorText(attemptRes.status, errText)), {
        status: attemptRes.status,
      });
    }
  }

  if (!response) {
    throw Object.assign(new Error(parseFoundryErrorText(lastErrorStatus || 404, lastErrText)), {
      status: lastErrorStatus || 404,
    });
  }

  /**
   * A keret mérése a VISSZAKAPOTT bájtokból: a modell nem feltétlenül a kért
   * méretet adja vissza, és eddig ezt senki nem nézte meg. A fejléc-olvasó
   * ugyanaz, ami a bemenet méretét is megállapítja.
   */
  const frameFields = (dataUrl: string, mimeType: string) => {
    const comma = dataUrl.indexOf(',');
    const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
    const dims = readImageDimensions(Buffer.from(b64, 'base64'), mimeType);
    return {
      requestedSize,
      sentSize: finalSentSize,
      sizeFallbackUsed: sizeFallbackUsedAny,
      outputWidth: dims?.width ?? null,
      outputHeight: dims?.height ?? null,
    };
  };

  const contentType = response.headers.get('content-type') ?? '';

  if (contentType.startsWith('image/')) {
    const arrayBuffer = await response.arrayBuffer();
    const b64 = Buffer.from(arrayBuffer).toString('base64');
    const mimeType = detectImageMimeFromBase64(b64, contentType);
    const dataUrl = `data:${mimeType};base64,${b64}`;
    return {
      dataUrl,
      mimeType,
      model: config.deployment,
      targetUrl,
      appliedFidelity: fidelity,
      droppedFidelityFields,
      ...frameFields(dataUrl, mimeType),
    };
  }

  const json = (await response.json()) as unknown;
  const extracted = extractImageFromFoundryJson(json);

  if (extracted.base64) {
    if (extracted.base64.startsWith('data:image/')) {
      const mimeMatch = extracted.base64.match(/^data:([^;]+);base64,/);
      const mimeType = mimeMatch?.[1] || 'image/png';
      return {
        dataUrl: extracted.base64,
        mimeType,
        model: config.deployment,
        targetUrl,
        appliedFidelity: fidelity,
        droppedFidelityFields,
        ...frameFields(extracted.base64, mimeType),
      };
    }
    const mimeType = detectImageMimeFromBase64(extracted.base64, 'image/png');
    const dataUrl = `data:${mimeType};base64,${extracted.base64}`;
    return {
      dataUrl,
      mimeType,
      model: config.deployment,
      targetUrl,
      appliedFidelity: fidelity,
      droppedFidelityFields,
      ...frameFields(dataUrl, mimeType),
    };
  }

  if (extracted.url) {
    const imgRes = await fetch(extracted.url, { signal: abortSignal });
    if (!imgRes.ok) {
      throw new Error(`A generált kép URL letöltése sikertelen (${imgRes.status}).`);
    }
    const imgCt = imgRes.headers.get('content-type') ?? '';
    const arrayBuffer = await imgRes.arrayBuffer();
    const b64 = Buffer.from(arrayBuffer).toString('base64');
    const mimeType = detectImageMimeFromBase64(b64, imgCt);
    const dataUrl = `data:${mimeType};base64,${b64}`;
    return {
      dataUrl,
      mimeType,
      model: config.deployment,
      targetUrl,
      appliedFidelity: fidelity,
      droppedFidelityFields,
      ...frameFields(dataUrl, mimeType),
    };
  }

  throw new Error('A Microsoft Foundry válasza nem tartalmazott generált képadatot.');
}

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * A REFERENCIAKÉPEK SZEREPEINEK LEÍRÁSA A PROMPTBAN
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * A MAI-Image-2.7 **1–5 referenciaképet** fogad. A sorrend önmagában NEM
 * elég: a modell a képeket és a szöveget EGYÜTT értelmezi. Ha a prompt
 * nem mondja meg, melyik kép mit jelent, a modell a saját priorjából
 * tölti ki a hiányt — és pontosan ez a hiba, amit meg akarunk szüntetni.
 *
 * MÉRVE: a (22) renderen a kapcsoló 40×40 px volt a forráson, és a modell
 * a priorjából rajzolta: szürke, domború műanyag panel erős árnyékkal.
 * Ha a kivágás 512 px-en bement volna, a modell LÁTTA volna — és nem
 * találja ki.
 *
 * A szöveg ezért NEM általános: minden szerephez megmondja a FELADATOT,
 * és különösen azt, hogy a részlet-kivágás nem másolandó be — csak az
 * anyag és a forma forrása.
 */
export function describeReferenceRoles(images: FoundryInputImage[]): string {
  const described = images
    .map((img, idx) => ({ img, idx }))
    .filter(({ img }) => Boolean(img.role));
  if (described.length === 0) return '';

  const lines: string[] = [];
  for (const { img, idx } of described) {
    const label = img.roleLabel ? ` — ${img.roleLabel}` : '';
    const n = idx + 1;
    switch (img.role) {
      case 'scene':
        lines.push(
          `${n}. kép: a TELJES JELENET${label}. Ez a jelenet, a fény és az anyagok forrása.`
        );
        break;
      case 'structure':
        lines.push(
          `${n}. kép: a SZERKEZET (élek kiemelve)${label}. Ez a geometria horgonya: ` +
            `a falak, bútorok és nyílászárók helye EBBŐL olvasandó. A kimenetnek ezt a ` +
            `szerkezetet kell követnie. **Ez egy VONALRAJZ a szerkezetről — NEM kell bemásolni ` +
            `a képbe.** A színt, az anyagot és a fényt mindig a jelenet képéből vedd; ez a rajz ` +
            `kizárólag azt mutatja, MI HOL VAN és MI NEM MOZDULHAT.`
        );
        break;
      case 'geometry':
        lines.push(
          `${n}. kép: a GEOMETRIAI REFERENCIA${label}. A pontos méretek és az elrendezés forrása.`
        );
        break;
      case 'detail':
        lines.push(
          `${n}. kép: RÉSZLET-REFERENCIA${label}, felnagyítva. **Ezt NEM kell bemásolni a képbe.** ` +
            `Az egyetlen dolga, hogy MEGMUTASSA, milyen ez a részlet: az anyaga, a színe, a formája, ` +
            `az arányai. A kimeneten ezt a részletet UGYANÍGY kell megjeleníteni, a saját helyén. ` +
            `A felnagyítás miatt ne kerüljön a kimenetre nagyobb méretben.`
        );
        break;
    }
  }

  return ['REFERENCIAKÉPEK — SZEREPEK:', ...lines].join('\n');
}
