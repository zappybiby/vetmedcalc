
import { criValuesDiffer, roundCalculatedToIncrement } from './criRounding';

type SearchParams = {
  S_mg_per_mL: number;            // stock mg/mL
  C_target: number;               // requested concentration (may be capped by S)
  minConcentration?: number;      // minimum strength that can deliver the dose within the fluid limit
  V_target: number;               // target bag volume
  incDrug: number;                // drug syringe increment (mL)
  incDil: number;                 // diluent syringe increment (mL)
  maxFillsPerLiquid: number;      // max draws (each can be up to syringe capacity)
  drugSyr: SyringeDef;
  dilSyr: SyringeDef;
  weightings: { conc: number; vol: number }; // objective weighting
  spanSteps: number;              // +/- steps around nearest m0
};

type SearchResult = {
  vStock: number;
  vDil: number;
  V: number;
  C_final: number;
  concErr: number;
  volErr: number;
};

type SearchOutcome = {
  best: SearchResult | null;
  candidatesConsidered: number;
  candidatesScored: number;
};

/**
 * Search a grid of feasible (stock,diluent) volumes that are multiples of increments,
 * trying to hit both the concentration ratio and the total volume.
 *
 * We parametrize by m = ticks of drug. For each m, compute the ideal total V from ratio,
 * then snap diluent to its increment and evaluate.
 */
function searchSnappedVolumes(p: SearchParams): SearchOutcome {
  const ratio = p.C_target / p.S_mg_per_mL; // desired vStock / V
  const drugTicksPerMl = 1 / p.incDrug;
  const diluentTicksPerMl = 1 / p.incDil;
  const m0 = Math.round(roundCalculatedToIncrement(ratio * p.V_target, p.incDrug) * drugTicksPerMl);
  const span = ratio === 1 ? 0 : p.spanSteps;
  const mMin = Math.max(1, m0 - span);
  const mMax = Math.min(m0 + span, Math.floor(p.maxFillsPerLiquid * p.drugSyr.sizeCc * drugTicksPerMl));

  let best: SearchResult | null = null;
  let candidatesConsidered = 0;
  let candidatesScored = 0;

  for (let m = mMin; m <= mMax; m++) {
    const vStock = m / drugTicksPerMl;

    // If ratio≈1, ideal diluent may be zero; otherwise estimate ideal total and diluent
    const V_ideal = vStock / ratio;
    const vDilIdeal = Math.max(0, V_ideal - vStock);

    // Snap diluent to its increment (try nearest and neighbors to give the search wiggle room)
    const nIdeal = Math.round(roundCalculatedToIncrement(vDilIdeal, p.incDil) * diluentTicksPerMl);
    const first = Math.max(0, nIdeal - 2);
    const last = ratio === 1 ? 0 : Math.min(nIdeal + 2, Math.floor(p.maxFillsPerLiquid * p.dilSyr.sizeCc * diluentTicksPerMl));
    for (let n = first; n <= last; n++) {
      const vDil = n / diluentTicksPerMl;
      const V = vStock + vDil;
      if (V <= 0) continue;

      candidatesConsidered++;

      const C_final = p.S_mg_per_mL * (vStock / V);
      if (p.minConcentration && C_final < p.minConcentration * (1 - 8 * Number.EPSILON)) continue;
      const concErr = Math.abs(C_final - p.C_target) / p.C_target;
      const volErr = Math.abs(V - p.V_target) / p.V_target;

      candidatesScored++;

      // Objective: weighted sum; prioritize concentration match
      const score = p.weightings.conc * concErr + p.weightings.vol * volErr;

      if (!best) {
        best = { vStock, vDil, V, C_final, concErr, volErr };
      } else {
        const bestScore = p.weightings.conc * best.concErr + p.weightings.vol * best.volErr;
        if (score < bestScore) best = { vStock, vDil, V, C_final, concErr, volErr };
      }
    }
  }

  return { best, candidatesConsidered, candidatesScored };
}

// ---------- main entry ----------

export function computeMixturePlan(input: MappingInput): MixturePlan {
  const {
    weightKg,
    medication,
    desiredDose,
    doseUnit,
    desiredRateMlPerHr,
    desiredDurationHr,
    syringes,
    typicalRateMlPerHr,
    maxFillsPerLiquid = 20,
    searchSpanSteps = 400,
    searchWeight = { conc: 0.8, vol: 0.2 },
  } = input;

  // 1) Normalize stock to mg/mL
  const S_mg_per_mL = normalizeConcToMgPerMl(medication.concentration);

  // 2) Needed concentration for chosen mapping
  const C_needed = computeNeededConcentrationMgPerMl(doseUnit, desiredDose, weightKg, desiredRateMlPerHr);

  // 3) Feasibility: cannot exceed stock concentration by dilution
  const strengthsMatch = !criValuesDiffer(C_needed, S_mg_per_mL);
  const feasibleAtDesiredRate = C_needed <= S_mg_per_mL || strengthsMatch;
  const C_target = strengthsMatch ? S_mg_per_mL : Math.min(C_needed, S_mg_per_mL);

  // 4) Choose planning rate (for duration sizing)
  const r_plan = typicalRateMlPerHr && typicalRateMlPerHr > 0 ? typicalRateMlPerHr : desiredRateMlPerHr;

  // 5) Target bag volume for desired duration
  const V_target = desiredDurationHr * r_plan;

  // 6) Raw ideal volumes (before considering increments)
  const rawStock = (C_target / S_mg_per_mL) * V_target;
  const rawDil = V_target - rawStock;

  // 7) Pick syringes (heuristic: pick the smallest that can do 1 fill; otherwise largest)
  const drugSyr = chooseSyringeForVolume(rawStock, syringes);
  const dilSyr  = chooseSyringeForVolume(rawDil,  syringes);

  // 8) Search snapped solution under increments
  const search = searchSnappedVolumes({
    S_mg_per_mL,
    C_target,
    minConcentration: input.minConcentrationMgPerMl,
    V_target,
    incDrug: drugSyr.incrementMl,
    incDil: dilSyr.incrementMl,
    maxFillsPerLiquid,
    drugSyr,
    dilSyr,
    weightings: searchWeight,
    spanSteps: searchSpanSteps,
  });

  // If search fails (should be rare), fall back to naive rounding
  let snappedStock = rawStock;
  let snappedDil = rawDil;
  let C_final: number;

  const best = search.best;
  let snappingMethod: MixturePlan['optimization']['method'] = 'fallback';

  if (best) {
    snappedStock = best.vStock;
    snappedDil = best.vDil;
    C_final = best.C_final;
    snappingMethod = 'search';
  } else {
    snappedStock = roundCalculatedToIncrement(rawStock, drugSyr.incrementMl);
    // Maintain ratio as best we can with diluent increment
    const ratio = C_target / S_mg_per_mL;
    const V_from_ratio = ratio > 0 ? (snappedStock / ratio) : V_target;
    snappedDil = roundCalculatedToIncrement(Math.max(0, V_from_ratio - snappedStock), dilSyr.incrementMl);
    C_final = snappedStock > 0 ? S_mg_per_mL * (snappedStock / (snappedStock + snappedDil)) : 0;
  }

  const V_final = snappedStock + snappedDil;

  // 9) Errors vs targets
  const relConcErr = Math.abs(C_final - C_target) / C_target;
  const relVolErr = Math.abs(V_final - V_target) / V_target;

  // 10) Build draw plans (fills = ceil(volume / syringe size))
  const stockFills = Math.ceil(snappedStock / drugSyr.sizeCc);
  const dilFills   = Math.ceil(snappedDil  / dilSyr.sizeCc);

  // 11) Mapping outcomes
  const mappingRate = (unitConstant(doseUnit) * desiredDose * weightKg) / C_final; // r s.t. D at C_final
  const deliveredAtDesiredRate = deliveredDoseFrom(C_final, desiredRateMlPerHr, weightKg, doseUnit);

  const plan: MixturePlan = {
    feasibleAtDesiredRate,

    neededConcentrationMgPerMl: C_needed,
    chosenConcentrationMgPerMl: C_final,
    stockConcentrationMgPerMl: S_mg_per_mL,

    desiredRateMlPerHr,
    mappingRateMlPerHr: mappingRate,             // equals desiredRate if concentration hit exactly
    deliveredDoseAtDesiredRate: deliveredAtDesiredRate,                  // useful if not feasible/exact

    targetTotalVolumeMl: V_target,
    finalTotalVolumeMl: V_final,
    rawStockVolumeMl: rawStock,
    rawDiluentVolumeMl: rawDil,
    snappedStockVolumeMl: snappedStock,
    snappedDiluentVolumeMl: snappedDil,

    stockDraw: {
      syringeId: drugSyr.id,
      syringeLabel: drugSyr.label,
      incrementMl: drugSyr.incrementMl,
      syringeSizeMl: drugSyr.sizeCc,
      fills: stockFills,
      volumeMl: snappedStock,
    },
    diluentDraw: {
      syringeId: dilSyr.id,
      syringeLabel: dilSyr.label,
      incrementMl: dilSyr.incrementMl,
      syringeSizeMl: dilSyr.sizeCc,
      fills: dilFills,
      volumeMl: snappedDil,
    },

    relConcentrationErrorPct: relConcErr * 100,
    relTotalVolumeErrorPct: relVolErr * 100,
    doseUnit,

    optimization: {
      method: snappingMethod,
      candidatesConsidered: search.candidatesConsidered,
      candidatesScored: search.candidatesScored,
      spanSteps: searchSpanSteps,
      weight: searchWeight,
    },
  };

  return plan;
}
import type { DoseUnit, MedicationDef, MedicationConcentration, SyringeDef } from '../definitions/types';
export type { DoseUnit } from '../definitions/types';

export type MappingInput = {
  weightKg: number;
  medication: MedicationDef;         // uses medication.concentration (mg/mL or mcg/mL)
  desiredDose: number;               // numeric dose value
  doseUnit: DoseUnit;                // 'mcg/kg/min' | 'mg/kg/min' | 'mg/kg/hr' | 'mg/kg/day' | 'mcg/kg/hr'
  desiredRateMlPerHr: number;        // r_ref (the pump rate that should equal the dose)
  desiredDurationHr: number;         // T_hr
  syringes: readonly SyringeDef[];   // from your SYRINGES list
  typicalRateMlPerHr?: number;       // if you expect to run mostly above/below r_ref
  minConcentrationMgPerMl?: number;
  maxFillsPerLiquid?: number;        // default 20 (per syringe chosen for drug/diluent)
  searchSpanSteps?: number;          // default 400 (± around the nearest stock ticks)
  searchWeight?: { conc: number; vol: number }; // default conc: 0.8, vol: 0.2
};

export type DrawPlan = {
  syringeId: string;
  syringeLabel?: string;
  incrementMl: number;
  syringeSizeMl: number;
  fills: number;           // how many full/partial fills to measure the volume
  volumeMl: number;        // total volume to draw with this syringe
};

export type MixturePlan = {
  feasibleAtDesiredRate: boolean;

  // Target mapping & concentration
  neededConcentrationMgPerMl: number;        // C_needed
  chosenConcentrationMgPerMl: number;        // C_final after rounding
  stockConcentrationMgPerMl: number;         // S (normalized)

  // Rate mapping outcomes
  desiredRateMlPerHr: number;                // requested r_ref
  mappingRateMlPerHr: number;                // r_map if stock too weak, else == desiredRate
  deliveredDoseAtDesiredRate: number;        // in the same unit as input dose
  doseUnit: DoseUnit;

  // Volumes (raw target vs snapped)
  targetTotalVolumeMl: number;               // T * r_plan
  finalTotalVolumeMl: number;                // snapped to increments
  rawStockVolumeMl: number;                  // before snapping
  rawDiluentVolumeMl: number;
  snappedStockVolumeMl: number;              // after snapping
  snappedDiluentVolumeMl: number;

  // Syringe plans (how to measure)
  stockDraw: DrawPlan;
  diluentDraw: DrawPlan;

  // Errors
  relConcentrationErrorPct: number;
  relTotalVolumeErrorPct: number;

  optimization: {
    method: 'search' | 'fallback';
    candidatesConsidered: number;
    candidatesScored: number;
    spanSteps: number;
    weight: { conc: number; vol: number };
  };
};

// ---------- core helpers ----------

export function unitConstant(doseUnit: DoseUnit): number {
  // Pump delivers mg/hr = (mg/mL * mL/hr).
  // Convert dose units to mg/hr·kg so that:
  //   C_needed = (U * D * W) / r_ref
  // where U converts the entered dose to mg/hr per kg.
  // Cases:
  // - 'mg/kg/hr'  → U = 1
  // - 'mg/kg/min' → U = 60
  // - 'mcg/kg/min'→ U = 60/1000 = 0.06
  // - 'mg/kg/day' → U = 1/24 ≈ 0.0416667
  // - 'mcg/kg/hr' → U = 1/1000 = 0.001
  switch (doseUnit) {
    case 'mcg/kg/min':
      return 0.06;
    case 'mg/kg/min':
      return 60;
    case 'mg/kg/day':
      return 1 / 24;
    case 'mcg/kg/hr':
      return 1 / 1000;
    case 'mg/kg/hr':
    default:
      return 1.0;
  }
}

export function normalizeConcToMgPerMl(c: MedicationConcentration): number {
  if (c.units === 'mg/mL') return c.value;
  // mcg/mL -> mg/mL
  return c.value / 1000;
}

function computeNeededConcentrationMgPerMl(
  doseUnit: DoseUnit,
  desiredDose: number,
  weightKg: number,
  desiredRateMlPerHr: number
): number {
  const U = unitConstant(doseUnit);
  // C_needed = (U * D_ref * W) / r_ref (mg/mL)
  return (U * desiredDose * weightKg) / desiredRateMlPerHr;
}

function deliveredDoseFrom(C_mg_per_mL: number, r_mL_per_hr: number, W_kg: number, doseUnit: DoseUnit): number {
  // Rearranged: D = (C * r) / (U * W)
  const U = unitConstant(doseUnit);
  return (C_mg_per_mL * r_mL_per_hr) / (U * W_kg);
}

export function chooseSyringeForVolume(volMl: number, syringes: readonly SyringeDef[]): SyringeDef {
  // Prefer the smallest syringe that can do the job in <= max fills,
  // but we choose the smallest that minimizes increment (precision). We'll compute fills later.
  const sorted = [...syringes].sort((a, b) => a.sizeCc - b.sizeCc || a.incrementMl - b.incrementMl);
  // If volume fits in any syringe in 1 fill, pick the one with smallest increment among those
  const oneFillCandidates = sorted.filter(s => s.sizeCc >= volMl || !criValuesDiffer(s.sizeCc, volMl));
  if (oneFillCandidates.length) {
    // Among 1-fill candidates, pick smallest increment; tie-break by smallest size
    return oneFillCandidates.sort((a, b) => a.incrementMl - b.incrementMl || a.sizeCc - b.sizeCc)[0];
  }
  // Otherwise pick the largest syringe (for fewer fills)
  return sorted[sorted.length - 1];
}

function gcdInt(a: number, b: number): number {
  let x = Math.abs(a), y = Math.abs(b);
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}
