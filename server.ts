import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'inventory-db.json');

const DEFAULT_FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];

function getConfiguredModels(): string[] {
  const raw = process.env.GEMINI_MODELS;
  if (!raw || !raw.trim()) return DEFAULT_FALLBACK_MODELS;
  const parsed = raw
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : DEFAULT_FALLBACK_MODELS;
}

function isFatalAuthError(msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('"code":401') ||
    lower.includes('"code":403') ||
    lower.includes('permission_denied')
  );
}

interface SupplyRecord {
  catalogNo: string;
  productId?: string;
  description: string;
  [key: string]: unknown;
}

interface PersistedState {
  supplies: SupplyRecord[];
  locations: unknown[];
  assets: unknown[];
  flaggedItems: unknown[];
  auditLogs: unknown[];
  substituteLinks?: unknown[];
  updatedAt: string;
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readPersistedState(): PersistedState | null {
  try {
    ensureDataDir();
    if (!fs.existsSync(DB_FILE)) return null;
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    if (!raw.trim()) return null;
    return JSON.parse(raw) as PersistedState;
  } catch (err) {
    console.warn('Failed to read inventory-db.json:', err);
    return null;
  }
}

function writePersistedState(state: PersistedState): boolean {
  try {
    ensureDataDir();
    fs.writeFileSync(DB_FILE, JSON.stringify(state, null, 2), 'utf-8');
    return true;
  } catch (err) {
    console.error('Failed to write inventory-db.json:', err);
    return false;
  }
}

interface GudidLookupResult {
  catalogNo?: string;
  versionModelNumber?: string;
  brandName?: string;
  companyName?: string;
  packageDIs?: string[];
}

const MAX_GUDID_CACHE_ENTRIES = 2000;
const MAX_SUBSTITUTE_CACHE_ENTRIES = 500;
const MAX_LABEL_SCAN_CACHE_ENTRIES = 400;
const MAX_LABEL_IMAGE_BYTES = 1.5 * 1024 * 1024; // 1.5 MB strict cap
const ALLOWED_LABEL_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const DEFAULT_LABEL_SCAN_MODEL = 'gemini-3.1-flash-lite';
const DAILY_LABEL_SCAN_LIMIT = Math.max(
  50,
  Number(process.env.LABEL_SCAN_DAILY_LIMIT) || 800
);

interface LabelScanResultData {
  catalogNo: string;
  alternateCodes: string[];
  productName: string;
  manufacturer: string;
  lot: string;
  exp: string;
}

const gudidCache = new Map<string, GudidLookupResult>();
const labelScanCache = new Map<string, LabelScanResultData>();
const substituteSearchCache = new Map<
  string,
  {
    summary: string;
    candidates: unknown[];
    sources: { title: string; url: string }[];
    modelUsed?: string;
  }
>();

let dailyLabelScanCounter = {
  dayKey: new Date().toISOString().slice(0, 10),
  count: 0,
};

function consumeDailyLabelScanBudget(): boolean {
  const todayKey = new Date().toISOString().slice(0, 10);
  if (dailyLabelScanCounter.dayKey !== todayKey) {
    dailyLabelScanCounter = { dayKey: todayKey, count: 0 };
  }
  if (dailyLabelScanCounter.count >= DAILY_LABEL_SCAN_LIMIT) {
    return false;
  }
  dailyLabelScanCounter.count += 1;
  return true;
}

function setBoundedCache<K, V>(map: Map<K, V>, key: K, value: V, maxEntries: number) {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) {
      map.delete(oldestKey);
    }
  }
  map.set(key, value);
}

function createSlidingWindowRateLimiter(maxRequests: number, windowMs: number) {
  const hitsByClient = new Map<string, number[]>();

  return (clientKey: string): boolean => {
    const now = Date.now();
    const cutoff = now - windowMs;
    const existing = hitsByClient.get(clientKey) || [];
    const recent = existing.filter((ts) => ts > cutoff);

    if (recent.length >= maxRequests) {
      hitsByClient.set(clientKey, recent);
      return false;
    }

    recent.push(now);
    hitsByClient.set(clientKey, recent);

    if (hitsByClient.size > 1000) {
      for (const [key, timestamps] of hitsByClient.entries()) {
        if (timestamps.length === 0 || timestamps[timestamps.length - 1] <= cutoff) {
          hitsByClient.delete(key);
        }
      }
    }

    return true;
  };
}

const allowAiSubstituteSearch = createSlidingWindowRateLimiter(12, 60 * 1000);
const allowLabelScan = createSlidingWindowRateLimiter(12, 60 * 1000);
const allowBulkGudidEnrich = createSlidingWindowRateLimiter(3, 5 * 60 * 1000);

function getClientRateKey(req: express.Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`));
    }, ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

async function queryFdaGudidByDI(rawGtin: string): Promise<GudidLookupResult | null> {
  const digits = rawGtin.replace(/\D/g, '');
  if (digits.length < 10) return null;

  const candidates: string[] = [];
  if (digits.length === 14) {
    candidates.push(digits);
  } else {
    candidates.push(digits.padStart(14, '0'));
  }

  for (const gtin14 of candidates) {
    if (gudidCache.has(gtin14)) {
      return gudidCache.get(gtin14)!;
    }

    try {
      const url = `https://accessgudid.nlm.nih.gov/api/v3/devices/lookup.json?di=${encodeURIComponent(
        gtin14
      )}`;
      const response = await fetch(url, {
        headers: { Accept: 'application/json' },
      });

      if (!response.ok) continue;

      const data = (await response.json()) as {
        gudid?: {
          device?: {
            catalogNumber?: string;
            versionModelNumber?: string;
            brandName?: string;
            companyName?: string;
            identifiers?: {
              identifier?: Array<{
                deviceId?: string;
                packageType?: string;
              }>;
            };
          };
        };
      };

      const device = data?.gudid?.device;
      if (!device) continue;

      const catalogNo = (device.catalogNumber || device.versionModelNumber || '').trim();
      const versionModelNumber = (device.versionModelNumber || '').trim();
      const brandName = (device.brandName || '').trim();
      const companyName = (device.companyName || '').trim();

      const packageDIs: string[] = [];
      const idList = device.identifiers?.identifier;
      if (Array.isArray(idList)) {
        idList.forEach((entry) => {
          if (entry.deviceId) packageDIs.push(entry.deviceId.trim());
        });
      }

      const result: GudidLookupResult = {
        catalogNo: catalogNo || undefined,
        versionModelNumber: versionModelNumber || undefined,
        brandName: brandName || undefined,
        companyName: companyName || undefined,
        packageDIs,
      };

      setBoundedCache(gudidCache, gtin14, result, MAX_GUDID_CACHE_ENTRIES);
      return result;
    } catch {
      // Ignore individual network timeout and continue
    }
  }

  return null;
}

function buildDirectLookupSources(
  catalogNo: string,
  description: string,
  manufacturer?: string
): { title: string; url: string }[] {
  const mfg = manufacturer ? `${manufacturer} ` : '';
  const successorQuery = `${mfg}${catalogNo} discontinued replacement successor`;
  const altQuery = `${description} equivalent alternative medical device`;

  return [
    {
      title: `Google: ${catalogNo} Successor / Discontinuation`,
      url: `https://www.google.com/search?q=${encodeURIComponent(successorQuery)}`,
    },
    {
      title: `Google: Cross-Vendor Equivalents`,
      url: `https://www.google.com/search?q=${encodeURIComponent(altQuery)}`,
    },
    {
      title: `FDA AccessGUDID: Search ${catalogNo}`,
      url: `https://accessgudid.nlm.nih.gov/devices/search?query=${encodeURIComponent(catalogNo)}`,
    },
  ];
}

async function startServer() {
  const app = express();

  app.use(express.json({ limit: '15mb' }));

  app.get('/api/state', (_req, res) => {
    const state = readPersistedState();
    if (!state) {
      return res.json({ initialized: false, state: null });
    }
    return res.json({ initialized: true, state });
  });

  app.post('/api/state', (req, res) => {
    const { supplies, locations, assets, flaggedItems, auditLogs, substituteLinks } =
      req.body || {};
    if (!Array.isArray(supplies) || !Array.isArray(locations) || !Array.isArray(assets)) {
      return res.status(400).json({ error: 'Invalid inventory state payload' });
    }

    const payload: PersistedState = {
      supplies,
      locations,
      assets,
      flaggedItems: Array.isArray(flaggedItems) ? flaggedItems : [],
      auditLogs: Array.isArray(auditLogs) ? auditLogs : [],
      substituteLinks: Array.isArray(substituteLinks) ? substituteLinks : [],
      updatedAt: new Date().toISOString(),
    };

    const ok = writePersistedState(payload);
    if (!ok) {
      return res.status(500).json({ error: 'Failed to persist state on server' });
    }

    return res.json({ success: true, updatedAt: payload.updatedAt });
  });

  app.get('/api/udi-lookup/:gtin', async (req, res) => {
    const rawGtin = (req.params.gtin || '').replace(/\D/g, '');
    if (rawGtin.length < 10) {
      return res.status(400).json({ found: false, error: 'Invalid GTIN' });
    }

    const result = await queryFdaGudidByDI(rawGtin);
    if (!result) {
      return res.json({ found: false });
    }
    return res.json({ found: true, ...result });
  });

  app.post('/api/udi-bulk-enrich', async (req, res) => {
    if (!allowBulkGudidEnrich(getClientRateKey(req))) {
      return res.status(429).json({
        error: 'Bulk FDA GUDID sync is rate-limited to protect quotas. Please wait a few minutes and try again.',
      });
    }

    const incomingSupplies: SupplyRecord[] = Array.isArray(req.body?.supplies)
      ? req.body.supplies
      : readPersistedState()?.supplies || [];

    if (incomingSupplies.length === 0) {
      return res.json({
        supplies: [],
        enrichedItems: 0,
        newGtinsAdded: 0,
      });
    }

    const updatedSupplies = [...incomingSupplies];
    let enrichedItems = 0;
    let newGtinsAdded = 0;

    const CONCURRENCY = 6;

    for (let i = 0; i < updatedSupplies.length; i += CONCURRENCY) {
      const batchIndices: number[] = [];
      for (let j = i; j < Math.min(i + CONCURRENCY, updatedSupplies.length); j++) {
        if (updatedSupplies[j].productId && updatedSupplies[j].productId!.trim()) {
          batchIndices.push(j);
        }
      }

      await Promise.all(
        batchIndices.map(async (idx) => {
          const item = updatedSupplies[idx];
          const existingTokens = (item.productId || '')
            .split(/[,;|/\s]+/)
            .map((t) => t.trim())
            .filter(Boolean);

          const tokenSet = new Set<string>(existingTokens);
          const beforeCount = tokenSet.size;

          for (const token of existingTokens) {
            const digits = token.replace(/\D/g, '');
            if (digits.length < 10) continue;

            const gudid = await queryFdaGudidByDI(digits);
            if (gudid?.packageDIs && gudid.packageDIs.length > 0) {
              gudid.packageDIs.forEach((di) => {
                const cleanDi = di.replace(/\D/g, '');
                if (cleanDi.length >= 10) {
                  tokenSet.add(cleanDi);
                }
              });
              break;
            }
          }

          if (tokenSet.size > beforeCount) {
            enrichedItems++;
            newGtinsAdded += tokenSet.size - beforeCount;
            updatedSupplies[idx] = {
              ...item,
              productId: Array.from(tokenSet).join(', '),
            };
          }
        })
      );
    }

    const currentPersisted = readPersistedState();
    if (currentPersisted) {
      writePersistedState({
        ...currentPersisted,
        supplies: updatedSupplies,
        updatedAt: new Date().toISOString(),
      });
    }

    return res.json({
      supplies: updatedSupplies,
      enrichedItems,
      newGtinsAdded,
    });
  });

  /**
   * POST /api/substitutes/web-search
   * Uses gemini-3.5-flash-lite by default (fast & Free-Tier friendly), paired with
   * direct Google + FDA AccessGUDID verification links.
   * Set ENABLE_WEB_GROUNDING=true in .env once on Paid Tier 1 to enable live Google Search Grounding.
   */
  app.post('/api/substitutes/web-search', async (req, res) => {
    const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
    const { catalogNo, description, manufacturer, category, alias, department } =
      req.body || {};

    if (!catalogNo || !description) {
      return res.status(400).json({ error: 'catalogNo and description are required.' });
    }

    const directLinks = buildDirectLookupSources(catalogNo, description, manufacturer);

    if (!apiKey) {
      return res.json({
        summary:
          'GEMINI_API_KEY is not configured. Use the direct manufacturer and FDA GUDID links below to verify a replacement.',
        candidates: [],
        sources: directLinks,
      });
    }

    const cacheKey = `${String(catalogNo).trim().toUpperCase()}::${String(
      manufacturer || ''
    )
      .trim()
      .toUpperCase()}`;
    if (substituteSearchCache.has(cacheKey)) {
      return res.json(substituteSearchCache.get(cacheKey));
    }

    if (!allowAiSubstituteSearch(getClientRateKey(req))) {
      return res.json({
        summary:
          'AI substitute lookup rate limit reached for this minute to preserve API quotas. Use the direct Google & FDA GUDID links below or retry in a moment.',
        candidates: [],
        sources: directLinks,
      });
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const prompt = `EP/Cath Lab supply chain lookup for discontinued device:
- Vendor: ${manufacturer || 'Unknown'}
- Catalog #: ${catalogNo}
- Description: ${description}
- Alias/Dept: ${alias || category || department || 'EP / Cath Lab'}

Find: (1) official same-vendor successor SKU if discontinued, and (2) up to 2 cross-vendor equivalents matching French size, length, curve, and sheath compatibility.
Return ONLY valid JSON (no markdown):
{
  "summary": "1-2 sentence overview.",
  "candidates": [
    {
      "vendor": "Manufacturer",
      "catalogNo": "Exact Catalog # or 'Verify with Vendor'",
      "description": "Device name & key specs",
      "matchType": "direct_successor",
      "matchingSpecs": ["e.g. 8.5Fr", "71cm"],
      "specDifferences": ["e.g. Verify curve/sheath"],
      "clinicalNotes": "Brief verification note"
    }
  ]
}`;

    const models = getConfiguredModels();
    const enableGrounding = process.env.ENABLE_WEB_GROUNDING === 'true';

    const attempts: { model: string; useSearch: boolean; timeoutMs: number }[] = [];
    for (const model of models) {
      if (enableGrounding) {
        attempts.push({ model, useSearch: true, timeoutMs: 10000 });
      }
      attempts.push({ model, useSearch: false, timeoutMs: 10000 });
    }

    let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
    let lastErrorMessage = '';
    let usedWebSearch = false;
    let modelUsed = models[0];

    for (const attempt of attempts) {
      try {
        response = await withTimeout(
          ai.models.generateContent({
            model: attempt.model,
            contents: prompt,
            config: {
              ...(attempt.useSearch ? { tools: [{ googleSearch: {} }] } : {}),
              temperature: 0.1,
              maxOutputTokens: 900,
            },
          }),
          attempt.timeoutMs,
          `${attempt.model}${attempt.useSearch ? ' (web)' : ''}`
        );
        usedWebSearch = attempt.useSearch;
        modelUsed = attempt.model;
        break;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(
          `Substitute search failover (${attempt.model}, search=${attempt.useSearch}):`,
          msg
        );
        lastErrorMessage = msg;

        if (isFatalAuthError(msg)) {
          return res.status(401).json({
            error: `Gemini API authentication failed: ${msg}`,
          });
        }
      }
    }

    if (!response) {
      const isQuota =
        lastErrorMessage.includes('429') ||
        lastErrorMessage.includes('RESOURCE_EXHAUSTED');

      return res.json({
        summary: isQuota
          ? 'Gemini API quota is currently exhausted (429). Use the direct Google & FDA GUDID lookup links below.'
          : `AI search is temporarily unavailable (${lastErrorMessage}). Use the direct Google & FDA GUDID lookup links below.`,
        candidates: [],
        sources: directLinks,
      });
    }

    const rawText = (response.text || '').trim();
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    let parsed: { summary?: string; candidates?: unknown[] } = {
      summary: rawText,
      candidates: [],
    };

    if (jsonMatch) {
      try {
        parsed = JSON.parse(jsonMatch[0]);
      } catch {
        // Fall back to summary text if JSON parsing fails
      }
    }

    const groundingChunks =
      (response.candidates?.[0]?.groundingMetadata?.groundingChunks as Array<{
        web?: { title?: string; uri?: string };
      }>) || [];

    const seenUrls = new Set<string>();
    const groundedSources = groundingChunks
      .filter((chunk) => chunk.web?.uri)
      .map((chunk) => ({
        title: chunk.web?.title || chunk.web?.uri || 'Source',
        url: chunk.web!.uri!,
      }))
      .filter((s) => {
        if (seenUrls.has(s.url)) return false;
        seenUrls.add(s.url);
        return true;
      });

    const sources = groundedSources.length > 0 ? groundedSources : directLinks;

    const summaryPrefix = usedWebSearch
      ? ''
      : `(Answered via ${modelUsed} — verify exact catalog #s using the Google & FDA GUDID links below.) `;

    const payload = {
      summary:
        summaryPrefix +
        (parsed.summary ||
          'Search completed. Verify all candidates against manufacturer IFU.'),
      candidates: Array.isArray(parsed.candidates) ? parsed.candidates : [],
      sources,
      modelUsed,
    };

    setBoundedCache(
      substituteSearchCache,
      cacheKey,
      payload,
      MAX_SUBSTITUTE_CACHE_ENTRIES
    );
    return res.json(payload);
  });

  /**
   * POST /api/scan-label
   * Fast, free-tier-safe medical package label reader powered by gemini-3.1-flash-lite.
   * Includes strict payload validation, SHA-256 deduplication cache, per-client throttling,
   * daily free-tier safety cap, and clean client fallback signaling to on-device OCR.
   */
  app.post('/api/scan-label', async (req, res) => {
    const rawImage = req.body?.imageBase64;
    const rawMime = req.body?.mimeType;

    if (typeof rawImage !== 'string' || !rawImage.trim()) {
      return res.status(400).json({ ok: false, error: 'imageBase64 is required.' });
    }

    let mimeType = typeof rawMime === 'string' ? rawMime.trim().toLowerCase() : 'image/jpeg';
    let base64Data = rawImage.trim();

    const dataUriMatch = base64Data.match(/^data:([a-z0-9/+.-]+);base64,(.+)$/i);
    if (dataUriMatch) {
      mimeType = dataUriMatch[1].toLowerCase();
      base64Data = dataUriMatch[2];
    }

    if (!ALLOWED_LABEL_MIMES.has(mimeType)) {
      return res.status(400).json({
        ok: false,
        error: 'Unsupported image MIME type. Only JPEG, PNG, or WebP images are allowed.',
      });
    }

    const compactBase64 = base64Data.replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/=]+$/.test(compactBase64)) {
      return res.status(400).json({ ok: false, error: 'Invalid base64 image payload.' });
    }

    const approxBytes = Math.floor((compactBase64.length * 3) / 4);
    if (approxBytes > MAX_LABEL_IMAGE_BYTES) {
      return res.status(413).json({
        ok: false,
        error: 'Label image exceeds 1.5 MB limit.',
      });
    }

    const imageHash = crypto.createHash('sha256').update(compactBase64).digest('hex');
    const cached = labelScanCache.get(imageHash);
    if (cached) {
      return res.json({
        ok: true,
        cached: true,
        modelUsed: 'cache',
        data: cached,
      });
    }

    const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
    if (!apiKey) {
      return res.json({
        ok: false,
        fallbackToLocalOcr: true,
        reason: 'no_api_key',
      });
    }

    if (!allowLabelScan(getClientRateKey(req))) {
      return res.json({
        ok: false,
        fallbackToLocalOcr: true,
        reason: 'rate_limited',
      });
    }

    if (!consumeDailyLabelScanBudget()) {
      return res.json({
        ok: false,
        fallbackToLocalOcr: true,
        reason: 'daily_cap_reached',
      });
    }

    const modelName = (process.env.GEMINI_LABEL_MODEL || DEFAULT_LABEL_SCAN_MODEL).trim();
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model: modelName,
          contents: [
            {
              inlineData: {
                mimeType,
                data: compactBase64,
              },
            },
            {
              text: 'Read this medical device package label carefully. Extract the exact REF / Catalog / Model number (prioritize the code printed next to REF, CAT, Catalog, Model, or Reorder No), any other visible catalog/UPN/GTIN codes in alternateCodes, a concise productName, manufacturer, LOT number, and expiration date (YYYY-MM-DD or MM/YYYY). Return empty strings if not clearly readable—never guess or invent codes.',
            },
          ],
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            temperature: 0,
            maxOutputTokens: 256,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                catalogNo: {
                  type: Type.STRING,
                  description: 'Primary REF / Catalog / Model number printed on the package',
                },
                alternateCodes: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: 'Other printed catalog, model, UPN, or GTIN codes on the label',
                },
                productName: {
                  type: Type.STRING,
                  description: 'Concise device name or description printed on the label',
                },
                manufacturer: {
                  type: Type.STRING,
                  description: 'Manufacturer or brand name if printed',
                },
                lot: {
                  type: Type.STRING,
                  description: 'LOT / batch number if visible',
                },
                exp: {
                  type: Type.STRING,
                  description: 'Expiration / Use By date if visible',
                },
              },
              required: ['catalogNo', 'alternateCodes', 'productName'],
            },
          },
        }),
        7500,
        `${modelName} label scan`
      );

      const rawText = (response.text || '').trim();
      const parsed = JSON.parse(rawText) as Partial<LabelScanResultData>;

      const cleanStr = (v: unknown, maxLen = 120) =>
        typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, maxLen) : '';

      const alternateCodes = Array.isArray(parsed.alternateCodes)
        ? parsed.alternateCodes
            .map((c) => cleanStr(c, 48))
            .filter((c) => c.length >= 3)
            .slice(0, 8)
        : [];

      const resultData: LabelScanResultData = {
        catalogNo: cleanStr(parsed.catalogNo, 48),
        alternateCodes,
        productName: cleanStr(parsed.productName, 140),
        manufacturer: cleanStr(parsed.manufacturer, 80),
        lot: cleanStr(parsed.lot, 48),
        exp: cleanStr(parsed.exp, 32),
      };

      setBoundedCache(labelScanCache, imageHash, resultData, MAX_LABEL_SCAN_CACHE_ENTRIES);

      return res.json({
        ok: true,
        cached: false,
        modelUsed: modelName,
        data: resultData,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('Label scan AI failover to local OCR:', msg);
      const isQuota =
        msg.includes('429') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.toLowerCase().includes('quota');
      return res.json({
        ok: false,
        fallbackToLocalOcr: true,
        reason: isQuota ? 'quota_exhausted' : 'service_unavailable',
      });
    }
  });

  const httpServer = http.createServer(app);

  const distPath = path.resolve(process.cwd(), 'dist');
  const isProd =
    process.env.NODE_ENV !== 'development' &&
    (process.env.NODE_ENV === 'production' ||
      process.env.npm_lifecycle_event === 'start') &&
    fs.existsSync(distPath);

  if (!isProd) {
    // In development / preview, ensure any previously installed production service worker
    // immediately skips waiting, clears stale Cache Storage entries, unregisters itself,
    // and reloads controlled windows to load live source files.
    const devSwKillerScript = `
self.addEventListener('install', () => {
  self.skipWaiting();
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    } catch {}
    try {
      await self.registration.unregister();
    } catch {}
    try {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clients) {
        if ('navigate' in client && client.url) {
          client.navigate(client.url);
        }
      }
    } catch {}
  })());
});
`.trim();

    app.get(['/sw.js', '/dev-sw.js'], (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.send(devSwKillerScript);
    });

    app.get('/registerSW.js', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.send('// Service worker disabled in development mode\n');
    });

    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          const baseName = path.basename(filePath);
          if (
            baseName === 'index.html' ||
            baseName === 'sw.js' ||
            baseName === 'registerSW.js' ||
            baseName === 'manifest.webmanifest'
          ) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`EP Inventory Portal server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();