import { Supply } from '../types/inventory';

export interface ParsedClinicalSpecs {
  french?: string; // e.g. "8F"
  lengthCm?: string; // e.g. "71cm"
  diameterMm?: string; // e.g. "28mm"
  wireInch?: string; // e.g. "0.035in"
  keywords: Set<string>;
}

export interface SpecMatchCandidate {
  supply: Supply;
  score: number;
  matchingSpecs: string[];
  specDifferences: string[];
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'pro',
  'plus',
  'kit',
  'set',
  'system',
  'medical',
  'corp',
  'inc',
  'each',
  'box',
  'sterile',
  'single',
  'use',
]);

export function parseClinicalSpecs(supply: Supply): ParsedClinicalSpecs {
  const blob = `${supply.description} ${supply.alias || ''} ${supply.category || ''}`;
  const lower = blob.toLowerCase();

  const frMatch = lower.match(/\b(\d+(?:\.\d+)?)\s*(?:fr|f|french)\b/);
  const cmMatch = lower.match(/\b(\d+(?:\.\d+)?)\s*cm\b/);
  const mmMatch = lower.match(/\b(\d+(?:\.\d+)?)\s*mm\b/);
  const inchMatch = lower.match(/\b(0?\.\d{2,3})\s*(?:in|inch|")?\b/);

  const tokens = lower
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t) && !/^\d+$/.test(t));

  return {
    french: frMatch ? `${frMatch[1]}F` : undefined,
    lengthCm: cmMatch ? `${cmMatch[1]}cm` : undefined,
    diameterMm: mmMatch ? `${mmMatch[1]}mm` : undefined,
    wireInch: inchMatch ? `${inchMatch[1]}in` : undefined,
    keywords: new Set(tokens),
  };
}

/**
 * Tier 2 Local Spec Auto-Matcher:
 * Finds in-stock catalog items with overlapping device type and physical dimensions,
 * explicitly calling out any dimension variances (e.g. 98cm vs 71cm) for clinical safety.
 */
export function findLocalSpecMatches(
  target: Supply,
  allSupplies: Supply[],
  excludeCatalogNos: Set<string>,
  maxResults: number = 5
): SpecMatchCandidate[] {
  const targetSpecs = parseClinicalSpecs(target);
  const targetCatLower = target.catalogNo.toLowerCase();
  const results: SpecMatchCandidate[] = [];

  for (const candidate of allSupplies) {
    const candCatLower = candidate.catalogNo.toLowerCase();
    if (candCatLower === targetCatLower || excludeCatalogNos.has(candCatLower)) {
      continue;
    }
    // Scenario 1 prioritizes in-stock, non-replaced items
    if (candidate.quantityOnHand <= 0) continue;
    if (candidate.lifecycleStatus === 'discontinued_replaced') continue;

    const candSpecs = parseClinicalSpecs(candidate);
    let score = 0;
    const matchingSpecs: string[] = [];
    const specDifferences: string[] = [];

    // Department / Category alignment
    if (target.category && candidate.category && target.category.toLowerCase() === candidate.category.toLowerCase()) {
      score += 25;
      matchingSpecs.push(candidate.category);
    } else if (target.department && candidate.department && target.department === candidate.department) {
      score += 8;
    }

    // French size comparison
    if (targetSpecs.french && candSpecs.french) {
      if (targetSpecs.french === candSpecs.french) {
        score += 30;
        matchingSpecs.push(targetSpecs.french);
      } else {
        score -= 10;
        specDifferences.push(`Size: ${candSpecs.french} vs ${targetSpecs.french}`);
      }
    }

    // Length comparison
    if (targetSpecs.lengthCm && candSpecs.lengthCm) {
      if (targetSpecs.lengthCm === candSpecs.lengthCm) {
        score += 25;
        matchingSpecs.push(targetSpecs.lengthCm);
      } else {
        specDifferences.push(`Length: ${candSpecs.lengthCm} vs ${targetSpecs.lengthCm}`);
      }
    }

    // Diameter comparison
    if (targetSpecs.diameterMm && candSpecs.diameterMm) {
      if (targetSpecs.diameterMm === candSpecs.diameterMm) {
        score += 25;
        matchingSpecs.push(targetSpecs.diameterMm);
      } else {
        specDifferences.push(`Diameter: ${candSpecs.diameterMm} vs ${targetSpecs.diameterMm}`);
      }
    }

    // Wire gauge / inch comparison
    if (targetSpecs.wireInch && candSpecs.wireInch) {
      if (targetSpecs.wireInch === candSpecs.wireInch) {
        score += 25;
        matchingSpecs.push(targetSpecs.wireInch);
      } else {
        specDifferences.push(`Wire: ${candSpecs.wireInch} vs ${targetSpecs.wireInch}`);
      }
    }

    // Clinical keyword overlap
    let sharedKeywords = 0;
    targetSpecs.keywords.forEach((kw) => {
      if (candSpecs.keywords.has(kw)) {
        sharedKeywords++;
      }
    });

    score += sharedKeywords * 12;

    // Require meaningful overlap so unrelated items don't show up
    if (score >= 28 && (sharedKeywords >= 2 || matchingSpecs.length >= 2)) {
      results.push({
        supply: candidate,
        score,
        matchingSpecs,
        specDifferences,
      });
    }
  }

  return results
    .sort((a, b) => b.score - a.score || b.supply.quantityOnHand - a.supply.quantityOnHand)
    .slice(0, maxResults);
}