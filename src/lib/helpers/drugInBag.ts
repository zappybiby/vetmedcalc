import { SYRINGES } from '../definitions/syringes';
import { chooseSyringeForVolume } from './doseMapping';
import { criValuesDiffer, roundCalculatedToIncrement, roundToIncrement } from './criRounding';

export const DOSE_TARGET_PCT = 1;
export const EARLY_MINUTES = 10;
export const LATE_MINUTES = 30;
const EPS = 1e-9;

type DrugInput = { name?: string; doseMgKgHr: number; concentrationMgMl: number };
type Input = {
  weightKg: number;
  bagMl: number;
  drugs: DrugInput[];
  increment: 1 | 0.1;
} & ({ mode: 'rate'; rateMlHr: number } | {
  mode: 'duration'; durationHr: number;
});

function prepare(input: Input, rate: number) {
  const hours = input.bagMl / rate;
  const drugs = [];
  let hundredthsMl = 0;
  let worstErrorPct = 0;
  for (const [index, drug] of input.drugs.entries()) {
    const amount = drug.doseMgKgHr * input.weightKg * hours;
    const rawDraw = amount / drug.concentrationMgMl;
    const syringe = chooseSyringeForVolume(rawDraw, SYRINGES);
    const draw = roundCalculatedToIncrement(rawDraw, syringe.incrementMl);
    if (draw === 0) {
      const name = drug.name || `Medication ${index + 1}`;
      return { plan: null, error: `${name}: the stock drug draw rounds to 0 mL on a ${syringe.incrementMl} mL scale at ${rate} mL/hr.` };
    }
    hundredthsMl += Math.round(draw * 100);
    const drawnMg = draw * drug.concentrationMgMl;
    const bagConcentrationMgMl = drawnMg / input.bagMl;
    const deliveredMgKgHr = bagConcentrationMgMl * rate / input.weightKg;
    const errorPct = (deliveredMgKgHr / drug.doseMgKgHr - 1) * 100;
    if (!Number.isSafeInteger(hundredthsMl) || !Number.isFinite(errorPct) || deliveredMgKgHr <= 0) {
      return { plan: null, error: 'The entered values exceed the calculation range.' };
    }
    const belowFirstMark = rawDraw < syringe.incrementMl && criValuesDiffer(rawDraw, syringe.incrementMl);
    const fills = Math.ceil(draw / syringe.sizeCc);
    drugs.push({ amount, rawDraw, syringe, draw, fills, belowFirstMark, bagConcentrationMgMl, deliveredMgKgHr, errorPct });
    worstErrorPct = Math.max(worstErrorPct, Math.abs(errorPct));
  }
  const totalDraw = hundredthsMl / 100;
  const removalMl = Math.ceil(totalDraw);
  if (removalMl > input.bagMl) return { plan: null, error: 'Required withdrawal exceeds the starting bag volume.' };
  if (removalMl === input.bagMl && totalDraw < input.bagMl) {
    return { plan: null, error: 'The whole-mL withdrawal would empty the bag and leave no base fluid for dilution.' };
  }
  return { plan: { rate, hours, drugs, totalDraw, removalMl, worstErrorPct } };
}
export type BagPlan = NonNullable<ReturnType<typeof prepare>['plan']>;
export type BagOutcome = { plan: BagPlan; error?: never } | { plan: null; error: string };

function prefer(candidate: BagPlan, best: BagPlan, duration: number): boolean {
  const candidateOnTarget = candidate.worstErrorPct <= DOSE_TARGET_PCT + EPS;
  const bestOnTarget = best.worstErrorPct <= DOSE_TARGET_PCT + EPS;
  if (candidateOnTarget !== bestOnTarget) return candidateOnTarget;
  // If no plan meets the goal, minimize the worst individual error first.
  if (!candidateOnTarget && Math.abs(candidate.worstErrorPct - best.worstErrorPct) > EPS) {
    return candidate.worstErrorPct < best.worstErrorPct;
  }
  const candidateLasts = candidate.hours >= duration - EPS;
  const bestLasts = best.hours >= duration - EPS;
  if (candidateLasts !== bestLasts) return candidateLasts;
  const candidateDistance = Math.abs(candidate.hours - duration);
  const bestDistance = Math.abs(best.hours - duration);
  if (Math.abs(candidateDistance - bestDistance) > EPS) return candidateDistance < bestDistance;
  return candidate.worstErrorPct < best.worstErrorPct;
}

/** Compare measurable preparations at each eligible pump setting.
 * Use the dose precision goal to rank plans within the allowed duration window.
 */
export function optimizeDrugBag(input: Input): BagOutcome {
  const positive = (v: number) => Number.isFinite(v) && v > 0;
  if (!positive(input.weightKg) || !positive(input.bagMl) || !input.drugs.length
    || !input.drugs.every(d => positive(d.doseMgKgHr) && positive(d.concentrationMgMl))) {
    return { plan: null, error: 'Complete the medication doses and concentrations.' };
  }
  const scale = input.increment === 0.1 ? 10 : 1;
  let firstTick: number;
  let lastTick: number;
  if (input.mode === 'rate') {
    if (!positive(input.rateMlHr)) return { plan: null, error: 'Enter a positive pump rate.' };
    firstTick = lastTick = Math.round(roundToIncrement(input.rateMlHr, input.increment) * scale);
    if (firstTick === 0) return { plan: null, error: `The requested rate rounds to 0 mL/hr at ${input.increment} mL/hr increments.` };
  } else {
    const { durationHr } = input;
    if (!positive(durationHr) || EARLY_MINUTES >= durationHr * 60) {
      return { plan: null, error: 'For durations of 10 minutes or less, enter a pump rate.' };
    }
    firstTick = Math.max(1, Math.ceil(input.bagMl / (durationHr + LATE_MINUTES / 60) * scale - EPS));
    lastTick = Math.floor(input.bagMl / (durationHr - EARLY_MINUTES / 60) * scale + EPS);
    if (lastTick < firstTick) return { plan: null, error: 'No pump rate fits the timing allowance. Change pump precision or enter a rate.' };
  }
  // Reject extreme inputs rather than blocking the UI or silently sampling the search.
  if (!Number.isSafeInteger(firstTick) || !Number.isSafeInteger(lastTick) || lastTick - firstTick > 100_000) {
    return { plan: null, error: 'Rate range is too large. Enter a pump rate instead.' };
  }
  let best: BagPlan | null = null;
  let error = 'No measurable preparation fits the available settings.';
  for (let tick = firstTick; tick <= lastTick; tick++) {
    const candidate = prepare(input, tick / scale);
    if (!candidate.plan) {
      error = candidate.error;
    } else if (!best || input.mode === 'rate' || prefer(candidate.plan, best, input.durationHr)) {
      best = candidate.plan;
    }
  }
  return best ? { plan: best } : { plan: null, error };
}
