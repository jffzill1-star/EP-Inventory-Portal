import {
  DailyTransactionRollup,
  PhysicianEncounter,
  PhysicianTransactionEvent,
  SingleUseAnchorClass,
  Supply,
} from '../types/inventory';

const ROLLING_GAP_MINUTES = 90;
const DUAL_ANCHOR_VERIFY_MAX_MINUTES = 30;
const LONG_CASE_MAX_GAP_MINUTES = 240;

const ANCHOR_CLASS_LABELS: Record<SingleUseAnchorClass, string> = {
  ablation_catheter: 'Ablation Catheter',
  ice_catheter: 'ICE Catheter',
  generator: 'Pacemaker / ICD Generator',
  laao_device: 'Watchman / LAAO Device',
};

export function getAnchorClassLabel(cls: SingleUseAnchorClass): string {
  return ANCHOR_CLASS_LABELS[cls];
}

/**
 * Classifies high-cost, single-patient clinical anchor devices where only ONE
 * "Used - Patient Procedure" charge belongs in a single clinical encounter.
 * (Additional units of the same class in the same case appear as wasted statuses
 * such as Discarded - Damaged or Opened - Attempted to Use.)
 */
export function classifySingleUseAnchor(
  catalogNo: string,
  description?: string,
  category?: string
): SingleUseAnchorClass | null {
  const haystack = `${catalogNo || ''} ${description || ''} ${category || ''}`.toLowerCase();

  // Exclude virtual per-procedure bundle SKUs or accessories/tubing/cables/sheaths
  if (
    haystack.includes('perproc') ||
    haystack.includes('pppr') ||
    haystack.includes('per procedure') ||
    haystack.includes('tru proc') ||
    haystack.includes('tubing') ||
    haystack.includes('cable') ||
    haystack.includes('sheath') ||
    haystack.includes('introducer') ||
    haystack.includes('dilator') ||
    haystack.includes('needle') ||
    haystack.includes('guidewire') ||
    haystack.includes('wire') ||
    haystack.includes('patch') ||
    haystack.includes('electrode pad')
  ) {
    return null;
  }

  // ICE Catheters
  if (
    haystack.includes('soundstar') ||
    haystack.includes('acunav') ||
    haystack.includes('viewflex') ||
    haystack.includes('intracardiac echo') ||
    (/\bice\b/.test(haystack) && (haystack.includes('cath') || haystack.includes('ultrasound')))
  ) {
    return 'ice_catheter';
  }

  // LAAO / Watchman Implants
  if (
    (haystack.includes('watchman') &&
      !haystack.includes('access') &&
      !haystack.includes('delivery')) ||
    (haystack.includes('amulet') && haystack.includes('occluder'))
  ) {
    return 'laao_device';
  }

  // Pacemaker / ICD / CRT Generators (exclude leads)
  const isLead = haystack.includes('lead') && !haystack.includes('leadless');
  if (
    !isLead &&
    (haystack.includes('generator') ||
      haystack.includes('pacemaker') ||
      /\bicd\b/.test(haystack) ||
      /\bcrt-d\b|\bcrt-p\b|\bcrtd\b|\bcrtp\b/.test(haystack) ||
      /\bipg\b/.test(haystack) ||
      haystack.includes('micra') ||
      haystack.includes('aveir') ||
      haystack.includes('s-icd') ||
      haystack.includes('emblem') ||
      haystack.includes('gallant') ||
      haystack.includes('cobalt') ||
      haystack.includes('assurity') ||
      haystack.includes('endurity') ||
      haystack.includes('azure') ||
      haystack.includes('accolade'))
  ) {
    return 'generator';
  }

  // Ablation Catheters (RF / PFA / Cryo)
  if (
    haystack.includes('ablation') ||
    haystack.includes('tactiflex') ||
    haystack.includes('tacticath') ||
    haystack.includes('thermocool') ||
    haystack.includes('qdot') ||
    haystack.includes('farawave') ||
    haystack.includes('pulsefield') ||
    haystack.includes('sphere-9') ||
    haystack.includes('sphere 9') ||
    haystack.includes('diamondtemp') ||
    haystack.includes('arctic front') ||
    haystack.includes('polarx') ||
    haystack.includes('flexability') ||
    haystack.includes('intellanav') ||
    haystack.includes('varipulse') ||
    haystack.includes('pulseselect')
  ) {
    return 'ablation_catheter';
  }

  return null;
}

/**
 * Returns true when two DIFFERENT single-use anchor classes belong to mutually
 * exclusive EP procedure families and must split into separate encounters.
 * - Pacemaker/ICD Generator vs. ICE Catheter -> ALWAYS split (confirmed rule)
 * - Pacemaker/ICD Generator vs. Ablation / Watchman -> ALWAYS split
 * - Ablation + ICE or Watchman + ICE -> ALLOWED in the same encounter
 */
export function areAnchorClassesMutuallyExclusive(
  a: SingleUseAnchorClass,
  b: SingleUseAnchorClass
): boolean {
  if (a === b) return false; // Same-class duplicates handled by hard boundary + 20-30m review rule
  if (a === 'generator' || b === 'generator') return true;
  if (
    (a === 'ablation_catheter' && b === 'laao_device') ||
    (a === 'laao_device' && b === 'ablation_catheter')
  ) {
    return false; // Concomitant AF ablation + Watchman LAAO cases can occur in one encounter
  }
  return false;
}

/**
 * Identifies pacemaker/ICD/CRT pacing & defibrillation leads (paired with Generator encounters).
 */
export function isPacingLeadItem(
  catalogNo: string,
  description?: string,
  category?: string
): boolean {
  const h = `${catalogNo || ''} ${description || ''} ${category || ''}`.toLowerCase();
  if (h.includes('leadless') || h.includes('guidewire') || h.includes('sheath')) return false;
  return (
    /\b(pacing\s*lead|pacemaker\s*lead|defib\w*\s*lead|icd\s*lead|lv\s*lead|rv\s*lead|ra\s*lead|cs\s*lead|selectsecure|tendril|capsure|durata|sprint\s*quattro|ingevity|optisure|solia|plexa|reliance)\b/.test(
      h
    ) ||
    (/\blead\b/.test(h) && (h.includes('3830') || h.includes('5076') || h.includes('model')))
  );
}

/**
 * Identifies transseptal puncture needles and transseptal delivery/steerable sheaths
 * used to audit ICE catheter accompaniment in Revenue Guardian Pre-Audit.
 */
export function isTransseptalItem(
  catalogNo: string,
  description?: string,
  category?: string
): boolean {
  const h = `${catalogNo || ''} ${description || ''} ${category || ''}`.toLowerCase();
  if (h.includes('perproc') || h.includes('pppr') || h.includes('tru proc')) return false;
  return /\b(transseptal|tsp\s*needle|brk-?\d?|nrg\s*transseptal|nrg\s*rf|versacross|baylis|swartz|sl0|sl1|sl2|sr0|agilis|vizigo|preface|faradrive|flexcath|steerable\s*introducer|steerable\s*sheath|watchman\s*access|tru\s*steerable)\b/.test(
    h
  );
}

/**
 * Identifies EP electroanatomic mapping reference patches and RF grounding/return electrode pads
 * used to audit Ablation Catheter companion billing in Revenue Guardian Pre-Audit.
 */
export function isMappingOrReturnPatch(
  catalogNo: string,
  description?: string,
  category?: string
): boolean {
  const h = `${catalogNo || ''} ${description || ''} ${category || ''}`.toLowerCase();
  const hasPatchWord = /\b(patch|patches|pad|pads|return\s*electrode|dispersive|grounding|neutral\s*electrode|polyhesive|reference\s*sensor|location\s*pad|body\s*surface)\b/.test(
    h
  );
  if (!hasPatchWord) return false;
  // Exclude unrelated sterile wound dressings / bandages
  if (/\b(tegaderm|gauze|bandage|dressing|alcohol|prep\s*pad)\b/.test(h)) return false;
  return true;
}

export function isUsedPatientProcedure(txType: string): boolean {
  return txType.trim().toLowerCase() === 'used - patient procedure';
}

export function isWasteStatus(txType: string): boolean {
  const lower = txType.trim().toLowerCase();
  return (
    lower === 'discarded - damaged' ||
    lower === 'opened - attempted to use' ||
    lower === 'opened - not used'
  );
}

export function formatClockTime(time24?: string): string {
  if (!time24) return '';
  const match = time24.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return time24;
  let h = parseInt(match[1], 10);
  const m = match[2];
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m} ${ampm}`;
}

function buildCoOccurrenceMap(
  rollups: DailyTransactionRollup[]
): Map<string, Map<string, number>> {
  const coMap = new Map<string, Map<string, number>>();
  for (const day of rollups) {
    for (const cluster of day.physicianClusters || []) {
      const cats = Object.keys(cluster.catalogCounts || {}).map((c) => c.trim().toUpperCase());
      for (const a of cats) {
        if (!coMap.has(a)) coMap.set(a, new Map());
        const inner = coMap.get(a)!;
        for (const b of cats) {
          if (a === b) continue;
          inner.set(b, (inner.get(b) || 0) + 1);
        }
      }
    }
  }
  return coMap;
}

function normalizeToken(v?: string): string {
  return (v || '').trim().toLowerCase();
}

export interface PhysicianEncounterResult {
  encounters: PhysicianEncounter[];
  allEvents: PhysicianTransactionEvent[];
  eventToEncounterId: Map<string, string>;
  hasExactTimestamps: boolean;
}

interface LegacyBucket {
  index: number;
  anchorClasses: Set<SingleUseAnchorClass>;
  anchorItems: (PhysicianTransactionEvent & { anchorClass: SingleUseAnchorClass })[];
  events: PhysicianTransactionEvent[];
  catalogSet: Set<string>;
  signals: Set<string>;
}

/**
 * Separates legacy day-aggregated rows (when scan timestamps haven't been backfilled yet)
 * into anchor-backed encounters using single-use anchor counts and clinical pairing rules:
 * - Each Used Pacemaker/ICD Generator unit creates its own Generator encounter (split from ICE)
 * - Each Used Ablation / Watchman pairs with 1 Used ICE catheter if present
 * - Remaining Used ICE catheters each create their own ICE encounter
 * - Companion items (e.g. pacing leads -> Generator, transseptal/patches -> Ablation/ICE) attach to matching cases
 */
function buildLegacyAnchorSeparatedEncounters(
  date: string,
  targetDoc: string,
  physicianName: string,
  dayEvents: PhysicianTransactionEvent[],
  supplyByCat: Map<string, Supply>,
  coOccurrenceMap: Map<string, Map<string, number>>
): {
  encounters: PhysicianEncounter[];
  events: PhysicianTransactionEvent[];
  eventToEncounterId: Map<string, string>;
} {
  const expandedAnchorsByClass: Record<
    SingleUseAnchorClass,
    (PhysicianTransactionEvent & { anchorClass: SingleUseAnchorClass })[]
  > = {
    generator: [],
    ablation_catheter: [],
    laao_device: [],
    ice_catheter: [],
  };
  const nonAnchorEvents: PhysicianTransactionEvent[] = [];

  for (const ev of dayEvents) {
    const sup = supplyByCat.get(ev.catalogNo.trim().toUpperCase());
    const cls = isUsedPatientProcedure(ev.txType)
      ? classifySingleUseAnchor(ev.catalogNo, ev.description || sup?.description, sup?.category)
      : null;

    if (cls) {
      const units = Math.max(1, Math.round(ev.qty || 1));
      for (let u = 0; u < units; u++) {
        const unitEv: PhysicianTransactionEvent & { anchorClass: SingleUseAnchorClass } = {
          ...ev,
          id: units > 1 ? `${ev.id}#u${u + 1}` : ev.id,
          qty: 1,
          anchorClass: cls,
        };
        expandedAnchorsByClass[cls].push(unitEv);
      }
    } else {
      nonAnchorEvents.push(ev);
    }
  }

  const totalAnchors =
    expandedAnchorsByClass.generator.length +
    expandedAnchorsByClass.ablation_catheter.length +
    expandedAnchorsByClass.laao_device.length +
    expandedAnchorsByClass.ice_catheter.length;

  const eventToEncounterId = new Map<string, string>();
  const flatEvents: PhysicianTransactionEvent[] = [];

  // If 0 or 1 anchor total on this legacy day, keep a single day-summary encounter
  if (totalAnchors <= 1) {
    const encId = `enc-${date}-${targetDoc.replace(/[^a-z0-9]/g, '')}-1`;
    const allAnchors = [
      ...expandedAnchorsByClass.generator,
      ...expandedAnchorsByClass.ablation_catheter,
      ...expandedAnchorsByClass.laao_device,
      ...expandedAnchorsByClass.ice_catheter,
    ];
    for (const ev of dayEvents) {
      eventToEncounterId.set(ev.id, encId);
      flatEvents.push(ev);
    }
    return {
      encounters: [
        {
          id: encId,
          leadPhysician: dayEvents[0]?.leadPhysician || physicianName,
          date,
          techNames: [],
          rooms: [],
          anchorItems: allAnchors,
          events: dayEvents,
          needsReview: false,
          groupingSignals: [
            'Day-level summary (re-upload Transaction Detail export to backfill scan timestamps & tech)',
          ],
          isDayFallback: true,
        },
      ],
      events: flatEvents,
      eventToEncounterId,
    };
  }

  const buckets: LegacyBucket[] = [];
  const createBucket = (
    anc: PhysicianTransactionEvent & { anchorClass: SingleUseAnchorClass },
    reason: string
  ): LegacyBucket => {
    const b: LegacyBucket = {
      index: buckets.length + 1,
      anchorClasses: new Set([anc.anchorClass]),
      anchorItems: [anc],
      events: [anc],
      catalogSet: new Set([anc.catalogNo.trim().toUpperCase()]),
      signals: new Set([reason]),
    };
    buckets.push(b);
    return b;
  };

  // 1. Pacemaker / ICD Generators -> always dedicated Generator encounters (never merged with ICE)
  for (const gen of expandedAnchorsByClass.generator) {
    createBucket(gen, `Anchor-separated Pacemaker/ICD case (${gen.catalogNo})`);
  }

  // 2. Ablation Catheters -> each gets its own encounter, pairing 1 ICE catheter if available
  const iceQueue = [...expandedAnchorsByClass.ice_catheter];
  for (const abl of expandedAnchorsByClass.ablation_catheter) {
    const b = createBucket(abl, `Anchor-separated Ablation case (${abl.catalogNo})`);
    const pairedIce = iceQueue.shift();
    if (pairedIce) {
      b.anchorClasses.add('ice_catheter');
      b.anchorItems.push(pairedIce);
      b.events.push(pairedIce);
      b.catalogSet.add(pairedIce.catalogNo.trim().toUpperCase());
      b.signals.add(`Paired ICE catheter (${pairedIce.catalogNo})`);
    }
  }

  // 3. Watchman / LAAO Implants -> each gets its own encounter, pairing 1 ICE catheter if available
  for (const laao of expandedAnchorsByClass.laao_device) {
    const b = createBucket(laao, `Anchor-separated LAAO/Watchman case (${laao.catalogNo})`);
    const pairedIce = iceQueue.shift();
    if (pairedIce) {
      b.anchorClasses.add('ice_catheter');
      b.anchorItems.push(pairedIce);
      b.events.push(pairedIce);
      b.catalogSet.add(pairedIce.catalogNo.trim().toUpperCase());
      b.signals.add(`Paired ICE catheter (${pairedIce.catalogNo})`);
    }
  }

  // 4. Remaining standalone ICE Catheters -> each creates its own ICE encounter
  for (const ice of iceQueue) {
    createBucket(ice, `Anchor-separated ICE case (${ice.catalogNo})`);
  }

  // 5. Assign non-anchor companion items to the best matching anchor encounter
  let genRoundRobin = 0;
  let iceRoundRobin = 0;
  const genBuckets = buckets.filter((b) => b.anchorClasses.has('generator'));
  const ablLaaoBuckets = buckets.filter(
    (b) => b.anchorClasses.has('ablation_catheter') || b.anchorClasses.has('laao_device')
  );
  const iceBuckets = buckets.filter((b) => b.anchorClasses.has('ice_catheter'));

  for (const ev of nonAnchorEvents) {
    const catUpper = ev.catalogNo.trim().toUpperCase();
    const sup = supplyByCat.get(catUpper);
    const desc = ev.description || sup?.description;
    let targetBucket: LegacyBucket | undefined;

    // Explicit clinical family affinity first
    if (isPacingLeadItem(ev.catalogNo, desc, sup?.category) && genBuckets.length > 0) {
      targetBucket = genBuckets[genRoundRobin % genBuckets.length];
      genRoundRobin++;
    } else if (
      (isTransseptalItem(ev.catalogNo, desc, sup?.category) ||
        isMappingOrReturnPatch(ev.catalogNo, desc, sup?.category)) &&
      (ablLaaoBuckets.length > 0 || iceBuckets.length > 0)
    ) {
      const pool = ablLaaoBuckets.length > 0 ? ablLaaoBuckets : iceBuckets;
      targetBucket = pool[iceRoundRobin % pool.length];
      iceRoundRobin++;
    } else if (
      isWasteStatus(ev.txType) &&
      classifySingleUseAnchor(ev.catalogNo, desc, sup?.category)
    ) {
      // Attach wasted anchor (e.g. Opened - Not Used ViewFlex ICE) to a matching anchor class bucket
      const wasteCls = classifySingleUseAnchor(ev.catalogNo, desc, sup?.category)!;
      targetBucket = buckets.find((b) => b.anchorClasses.has(wasteCls));
    }

    // Co-occurrence fallback
    if (!targetBucket) {
      const evCo = coOccurrenceMap.get(catUpper);
      let bestScore = -1;
      for (const b of buckets) {
        let score = 0;
        if (evCo) {
          b.catalogSet.forEach((existingCat) => {
            score = Math.max(score, evCo.get(existingCat) || 0);
          });
        }
        if (score > bestScore) {
          bestScore = score;
          targetBucket = b;
        }
      }
    }

    const chosen = targetBucket || buckets[0];
    chosen.events.push(ev);
    chosen.catalogSet.add(catUpper);
  }

  const encounters: PhysicianEncounter[] = buckets.map((b) => {
    const encId = `enc-${date}-${targetDoc.replace(/[^a-z0-9]/g, '')}-${b.index}`;
    for (const ev of b.events) {
      eventToEncounterId.set(ev.id, encId);
      flatEvents.push(ev);
    }
    b.signals.add('Re-upload Transaction Detail export for exact clock times & scanning tech');
    return {
      id: encId,
      leadPhysician: b.events[0]?.leadPhysician || physicianName,
      date,
      techNames: [],
      rooms: [],
      anchorItems: b.anchorItems,
      events: b.events,
      needsReview: false,
      groupingSignals: Array.from(b.signals),
      isDayFallback: true,
    };
  });

  return { encounters, events: flatEvents, eventToEncounterId };
}

/**
 * Builds chronological clinical encounters for a single physician using
 * Option 4 — Hybrid Signal-Based Grouping:
 *  1. 90-minute rolling gap (next scan - previous scan <= 90 min)
 *  2. Single-use "Used - Patient Procedure" Anchor Items as hard case boundaries
 *     (Generator always splits from ICE; Ablation/Watchman may share an encounter with ICE)
 *  3. 20–30 minute Dual-Anchor Verification Rule (tentatively linked + flagged for review)
 *  4. Flip-Lab Separation via scanning tech name + room/location transitions
 *  5. Long-Case Continuity (>90 min) via co-occurrence item pairing & same tech/room
 */
export function buildPhysicianEncounters(
  physicianName: string,
  transactionRollups: DailyTransactionRollup[],
  supplies: Supply[]
): PhysicianEncounterResult {
  const targetDoc = physicianName.trim().toLowerCase();
  if (!targetDoc) {
    return {
      encounters: [],
      allEvents: [],
      eventToEncounterId: new Map(),
      hasExactTimestamps: false,
    };
  }

  const supplyByCat = new Map<string, Supply>();
  for (const s of supplies) {
    supplyByCat.set(s.catalogNo.trim().toUpperCase(), s);
  }

  const coOccurrenceMap = buildCoOccurrenceMap(transactionRollups);

  const eventsByDate = new Map<string, PhysicianTransactionEvent[]>();
  let hasExactTimestamps = false;

  for (const day of transactionRollups) {
    const dayRealEvents = (day.physicianEvents || []).filter(
      (ev) => ev.leadPhysician.trim().toLowerCase() === targetDoc
    );

    if (dayRealEvents.length > 0) {
      for (const ev of dayRealEvents) {
        if (ev.time || ev.timestampMs !== undefined) {
          hasExactTimestamps = true;
        }
      }
      const list = eventsByDate.get(day.date) || [];
      list.push(...dayRealEvents);
      eventsByDate.set(day.date, list);
      continue;
    }

    // Legacy fallback: reconstruct day events from physicianClusters + wasteEvents
    const fallbackEvents: PhysicianTransactionEvent[] = [];
    const matchClusters = (day.physicianClusters || []).filter(
      (c) => c.leadPhysician.trim().toLowerCase() === targetDoc
    );
    for (const cluster of matchClusters) {
      Object.entries(cluster.catalogCounts || {}).forEach(([catKey, qty], idx) => {
        const upper = catKey.trim().toUpperCase();
        const sup = supplyByCat.get(upper);
        fallbackEvents.push({
          id: `legacy-used-${day.date}-${upper}-${idx}`,
          date: day.date,
          catalogNo: sup?.catalogNo || upper,
          description: sup?.description || upper,
          txType: 'Used - Patient Procedure',
          qty,
          leadPhysician: cluster.leadPhysician,
          synthetic: true,
        });
      });
    }

    const matchWaste = (day.wasteEvents || []).filter(
      (w) => (w.leadPhysician || '').trim().toLowerCase() === targetDoc
    );
    matchWaste.forEach((w, idx) => {
      const upper = w.catalogNo.trim().toUpperCase();
      const sup = supplyByCat.get(upper);
      const txLabel =
        w.bucket === 'discarded_damaged'
          ? 'Discarded - Damaged'
          : w.bucket === 'opened_attempted'
          ? 'Opened - Attempted to Use'
          : 'Opened - Not Used';
      fallbackEvents.push({
        id: `legacy-waste-${day.date}-${upper}-${w.bucket}-${idx}`,
        date: day.date,
        catalogNo: sup?.catalogNo || w.catalogNo,
        description: w.description || sup?.description || w.catalogNo,
        txType: txLabel,
        qty: w.qty,
        leadPhysician: w.leadPhysician || physicianName,
        synthetic: true,
      });
    });

    if (fallbackEvents.length > 0) {
      eventsByDate.set(day.date, fallbackEvents);
    }
  }

  const encounters: PhysicianEncounter[] = [];
  const allEvents: PhysicianTransactionEvent[] = [];
  const eventToEncounterId = new Map<string, string>();

  const sortedDates = Array.from(eventsByDate.keys()).sort((a, b) => a.localeCompare(b));

  for (const date of sortedDates) {
    const rawDayEvents = eventsByDate.get(date) || [];
    // Sort chronologically within the day
    const sortedDayEvents = [...rawDayEvents].sort((a, b) => {
      if (a.timestampMs !== undefined && b.timestampMs !== undefined) {
        return a.timestampMs - b.timestampMs;
      }
      if (a.time && b.time) return a.time.localeCompare(b.time);
      return a.id.localeCompare(b.id);
    });

    const dayHasTimestamps = sortedDayEvents.some(
      (e) => e.timestampMs !== undefined || Boolean(e.time)
    );

    // If this day only has legacy aggregated rows with no timestamps, separate cases by single-use anchors
    if (!dayHasTimestamps) {
      const legacy = buildLegacyAnchorSeparatedEncounters(
        date,
        targetDoc,
        physicianName,
        sortedDayEvents,
        supplyByCat,
        coOccurrenceMap
      );
      encounters.push(...legacy.encounters);
      allEvents.push(...legacy.events);
      legacy.eventToEncounterId.forEach((encId, evId) => eventToEncounterId.set(evId, encId));
      continue;
    }

    // Expand multi-unit single-use anchor rows (qty > 1) so each unit is evaluated by anchor rules
    const dayEvents: PhysicianTransactionEvent[] = [];
    for (const ev of sortedDayEvents) {
      const sup = supplyByCat.get(ev.catalogNo.trim().toUpperCase());
      const cls = isUsedPatientProcedure(ev.txType)
        ? classifySingleUseAnchor(ev.catalogNo, ev.description || sup?.description, sup?.category)
        : null;
      if (cls && (ev.qty || 1) > 1) {
        const units = Math.max(1, Math.round(ev.qty));
        for (let u = 0; u < units; u++) {
          dayEvents.push({
            ...ev,
            id: `${ev.id}#u${u + 1}`,
            qty: 1,
          });
        }
      } else {
        dayEvents.push(ev);
      }
    }

    // Active Hybrid Signal-Based Grouping
    interface WorkingEncounter {
      index: number;
      events: PhysicianTransactionEvent[];
      anchorItems: (PhysicianTransactionEvent & { anchorClass: SingleUseAnchorClass })[];
      anchorClassesSeen: Map<SingleUseAnchorClass, PhysicianTransactionEvent>;
      catalogSet: Set<string>;
      lastEvent: PhysicianTransactionEvent;
      lastTech: string;
      lastRoom: string;
      techSet: Set<string>;
      roomSet: Set<string>;
      needsReview: boolean;
      reviewReasons: string[];
      signals: Set<string>;
    }

    const dayWorking: WorkingEncounter[] = [];

    const startNewEncounter = (
      ev: PhysicianTransactionEvent,
      anchorClass: SingleUseAnchorClass | null,
      signalReason?: string
    ): WorkingEncounter => {
      const w: WorkingEncounter = {
        index: dayWorking.length + 1,
        events: [ev],
        anchorItems: anchorClass ? [{ ...ev, anchorClass }] : [],
        anchorClassesSeen: new Map(anchorClass ? [[anchorClass, ev]] : []),
        catalogSet: new Set([ev.catalogNo.trim().toUpperCase()]),
        lastEvent: ev,
        lastTech: normalizeToken(ev.techName),
        lastRoom: normalizeToken(ev.room),
        techSet: new Set(ev.techName ? [ev.techName.trim()] : []),
        roomSet: new Set(ev.room ? [ev.room.trim()] : []),
        needsReview: false,
        reviewReasons: [],
        signals: new Set(signalReason ? [signalReason] : []),
      };
      dayWorking.push(w);
      return w;
    };

    const appendToEncounter = (
      w: WorkingEncounter,
      ev: PhysicianTransactionEvent,
      anchorClass: SingleUseAnchorClass | null,
      signalReason?: string
    ) => {
      w.events.push(ev);
      w.catalogSet.add(ev.catalogNo.trim().toUpperCase());
      w.lastEvent = ev;
      if (ev.techName && ev.techName.trim()) {
        w.techSet.add(ev.techName.trim());
        w.lastTech = normalizeToken(ev.techName);
      }
      if (ev.room && ev.room.trim()) {
        w.roomSet.add(ev.room.trim());
        w.lastRoom = normalizeToken(ev.room);
      }
      if (anchorClass) {
        w.anchorItems.push({ ...ev, anchorClass });
        w.anchorClassesSeen.set(anchorClass, ev);
      }
      if (signalReason) w.signals.add(signalReason);
    };

    for (const ev of dayEvents) {
      const catUpper = ev.catalogNo.trim().toUpperCase();
      const sup = supplyByCat.get(catUpper);
      const anchorClass = isUsedPatientProcedure(ev.txType)
        ? classifySingleUseAnchor(ev.catalogNo, ev.description || sup?.description, sup?.category)
        : null;

      if (dayWorking.length === 0) {
        startNewEncounter(ev, anchorClass);
        continue;
      }

      const cur = dayWorking[dayWorking.length - 1];
      const gapFromPrevMin =
        ev.timestampMs !== undefined && cur.lastEvent.timestampMs !== undefined
          ? Math.max(0, Math.round((ev.timestampMs - cur.lastEvent.timestampMs) / 60000))
          : null;

      const evTech = normalizeToken(ev.techName);
      const evRoom = normalizeToken(ev.room);
      const roomChanged = Boolean(evRoom && cur.lastRoom && evRoom !== cur.lastRoom);
      const techChanged = Boolean(evTech && cur.lastTech && evTech !== cur.lastTech);

      // Co-occurrence check against items already in current encounter
      const evCoMap = coOccurrenceMap.get(catUpper);
      let coOccurrenceStrength = 0;
      if (evCoMap) {
        cur.catalogSet.forEach((existingCat) => {
          coOccurrenceStrength = Math.max(coOccurrenceStrength, evCoMap.get(existingCat) || 0);
        });
      }
      const sameItemWasteOrAddon = cur.catalogSet.has(catUpper) && isWasteStatus(ev.txType);

      // Signal 1: Explicit Room / Lab transition (Flip-Lab Separation)
      if (roomChanged) {
        startNewEncounter(
          ev,
          anchorClass,
          `Flip-lab split: room changed (${cur.events[cur.events.length - 1]?.room || 'prev'} → ${ev.room})`
        );
        continue;
      }

      // Signal 2A: Mutually Exclusive Anchor Classes (e.g., Pacemaker/ICD Generator vs. ICE Catheter)
      if (anchorClass) {
        let conflictingClass: SingleUseAnchorClass | null = null;
        for (const existingCls of cur.anchorClassesSeen.keys()) {
          if (areAnchorClassesMutuallyExclusive(anchorClass, existingCls)) {
            conflictingClass = existingCls;
            break;
          }
        }
        if (conflictingClass) {
          startNewEncounter(
            ev,
            anchorClass,
            `Anchor family split: ${getAnchorClassLabel(anchorClass)} separated from ${getAnchorClassLabel(conflictingClass)}`
          );
          continue;
        }
      }

      // Signal 2B: Same-Class Single-Use Anchor Boundary & 20-30 Min Verification Rule
      if (anchorClass && cur.anchorClassesSeen.has(anchorClass)) {
        const prevAnchor = cur.anchorClassesSeen.get(anchorClass)!;
        const gapFromAnchorMin =
          ev.timestampMs !== undefined && prevAnchor.timestampMs !== undefined
            ? Math.max(0, Math.round((ev.timestampMs - prevAnchor.timestampMs) / 60000))
            : gapFromPrevMin;

        // If a different scanning tech scanned the second anchor -> Flip-Lab split immediately
        if (techChanged) {
          startNewEncounter(
            ev,
            anchorClass,
            `Flip-lab split: new ${getAnchorClassLabel(anchorClass)} scanned by ${ev.techName}`
          );
          continue;
        }

        // 20-30 Minute Verification Rule: keep tentatively linked and flag for review
        if (gapFromAnchorMin !== null && gapFromAnchorMin <= DUAL_ANCHOR_VERIFY_MAX_MINUTES) {
          cur.needsReview = true;
          cur.reviewReasons.push(
            `Two ${getAnchorClassLabel(anchorClass)} items marked Used ${gapFromAnchorMin} min apart (${prevAnchor.catalogNo} & ${ev.catalogNo}) — verify accidental double-scan vs. dual-device case.`
          );
          appendToEncounter(
            cur,
            ev,
            anchorClass,
            `20–30m anchor verification (${gapFromAnchorMin}m apart)`
          );
          continue;
        }

        // Otherwise, hard case boundary: new single-use anchor starts a new encounter
        startNewEncounter(
          ev,
          anchorClass,
          `New single-use ${getAnchorClassLabel(anchorClass)} (${gapFromAnchorMin ?? '?'}m after prior anchor)`
        );
        continue;
      }

      // Signal 3: Flip-Lab Tech Batch Transition within 90 minutes
      if (
        techChanged &&
        gapFromPrevMin !== null &&
        gapFromPrevMin >= 20 &&
        !sameItemWasteOrAddon &&
        (anchorClass !== null || coOccurrenceStrength < 2)
      ) {
        startNewEncounter(
          ev,
          anchorClass,
          `Flip-lab split: scanning tech switched to ${ev.techName} (+${gapFromPrevMin}m)`
        );
        continue;
      }

      // Signal 4: 90-Minute Rolling Gap
      if (gapFromPrevMin === null || gapFromPrevMin <= ROLLING_GAP_MINUTES) {
        appendToEncounter(
          cur,
          ev,
          anchorClass,
          gapFromPrevMin !== null && gapFromPrevMin > 0
            ? 'Within 90-min rolling gap'
            : undefined
        );
        continue;
      }

      // Signal 5: Long-Case Continuity (>90 Minutes) via Item Pairing & Same Tech/Room
      if (
        gapFromPrevMin <= LONG_CASE_MAX_GAP_MINUTES &&
        !techChanged &&
        !roomChanged &&
        !anchorClass &&
        (sameItemWasteOrAddon || coOccurrenceStrength >= 2 || isWasteStatus(ev.txType))
      ) {
        appendToEncounter(
          cur,
          ev,
          null,
          `Long-case continuity (+${gapFromPrevMin}m via item pairing & same tech/room)`
        );
        continue;
      }

      // Default: Gap > 90 min without continuity signals -> new encounter
      startNewEncounter(ev, anchorClass, `Rolling gap > 90 min (+${gapFromPrevMin}m)`);
    }

    // Finalize working encounters for this date
    for (const w of dayWorking) {
      const encId = `enc-${date}-${targetDoc.replace(/[^a-z0-9]/g, '')}-${w.index}`;
      const firstEv = w.events[0];
      const lastEv = w.events[w.events.length - 1];

      for (const ev of w.events) {
        eventToEncounterId.set(ev.id, encId);
        allEvents.push(ev);
      }

      encounters.push({
        id: encId,
        leadPhysician: firstEv?.leadPhysician || physicianName,
        date,
        startTime: firstEv?.time,
        endTime: lastEv?.time,
        startMs: firstEv?.timestampMs,
        endMs: lastEv?.timestampMs,
        techNames: Array.from(w.techSet),
        rooms: Array.from(w.roomSet),
        anchorItems: w.anchorItems,
        events: w.events,
        needsReview: w.needsReview,
        reviewReason: w.reviewReasons.length > 0 ? w.reviewReasons.join(' ') : undefined,
        groupingSignals:
          w.signals.size > 0 ? Array.from(w.signals) : ['Single clinical scan cluster'],
        isDayFallback: false,
      });
    }
  }

  // Sort encounters newest first
  encounters.sort((a, b) => {
    const dCmp = b.date.localeCompare(a.date);
    if (dCmp !== 0) return dCmp;
    return (b.startMs ?? 0) - (a.startMs ?? 0);
  });

  // Sort all events newest first
  allEvents.sort((a, b) => {
    const dCmp = b.date.localeCompare(a.date);
    if (dCmp !== 0) return dCmp;
    if (a.timestampMs !== undefined && b.timestampMs !== undefined) {
      return b.timestampMs - a.timestampMs;
    }
    return (b.time || '').localeCompare(a.time || '');
  });

  return {
    encounters,
    allEvents,
    eventToEncounterId,
    hasExactTimestamps,
  };
}

/**
 * Builds grouped encounters across all physicians present in the provided rollups,
 * sorted newest-first, for department-wide Revenue Guardian Pre-Audit evaluation.
 */
export function buildAllPhysicianEncounters(
  transactionRollups: DailyTransactionRollup[],
  supplies: Supply[]
): PhysicianEncounter[] {
  const physicianNames = new Map<string, string>();
  for (const day of transactionRollups) {
    for (const ev of day.physicianEvents || []) {
      const clean = (ev.leadPhysician || '').trim();
      if (clean && !physicianNames.has(clean.toLowerCase())) {
        physicianNames.set(clean.toLowerCase(), clean);
      }
    }
    for (const c of day.physicianClusters || []) {
      const clean = (c.leadPhysician || '').trim();
      if (clean && !physicianNames.has(clean.toLowerCase())) {
        physicianNames.set(clean.toLowerCase(), clean);
      }
    }
    for (const w of day.wasteEvents || []) {
      const clean = (w.leadPhysician || '').trim();
      if (clean && !physicianNames.has(clean.toLowerCase())) {
        physicianNames.set(clean.toLowerCase(), clean);
      }
    }
  }

  const all: PhysicianEncounter[] = [];
  physicianNames.forEach((docName) => {
    const res = buildPhysicianEncounters(docName, transactionRollups, supplies);
    all.push(...res.encounters);
  });

  all.sort((a, b) => {
    const dCmp = b.date.localeCompare(a.date);
    if (dCmp !== 0) return dCmp;
    return (b.startMs ?? 0) - (a.startMs ?? 0);
  });

  return all;
}
