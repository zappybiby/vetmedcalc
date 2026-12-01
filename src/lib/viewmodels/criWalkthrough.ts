import type { DoseUnit } from '../definitions/types';
import { unitConstant, type MixturePlan } from '../helpers/doseMapping';
import { criValuesDiffer as different, doseDifferenceText, roundCalculatedPumpRate, roundCalculatedToIncrement } from '../helpers/criRounding';
import { DOSE_TARGET_PCT, EARLY_MINUTES, LATE_MINUTES, type BagPlan } from '../helpers/drugInBag';
import type { BuildParams, ResultCard } from './criViewModel';

type Draw = { liquid: string; ideal: number; actual: number; syringe: string };
export type StepRow = { label: string; why?: string; math: string; note?: string; draws?: Draw[] };
type Order = { dose: number; unit: DoseUnit; weight: number };
export const figure = (value: number) => String(Number(value.toPrecision(6)));
const q = (value: number, unit: string) => `${figure(value)} ${unit}`;
const ml = (value: number) => q(value, 'mL');
const mg = (value: number) => q(value, 'mg');
const strength = (value: number) => q(value, 'mg/mL');
const rate = (value: number) => q(value, 'mL/hr');
const hr = (value: number) => q(value, 'hr');
const hourly = (value: number) => q(value, 'mg/hr');
const hourlyMass = (o: Order) => unitConstant(o.unit) * o.dose * o.weight;

function equalsFor(...values: number[]): string {
  return values.some(value => different(value, Number(figure(value)))) ? '≈' : '=';
}

const conversions: Record<DoseUnit, [string, string]> = {
  'mg/kg/hr': ['', ''],
  'mg/kg/min': [' × 60 min/hr', ' ÷ 60 min/hr'],
  'mg/kg/day': [' ÷ 24 hr/day', ' × 24 hr/day'],
  'mcg/kg/hr': [' ÷ 1,000 mcg/mg', ' × 1,000 mcg/mg'],
  'mcg/kg/min': [' × 60 min/hr ÷ 1,000 mcg/mg', ' × 1,000 mcg/mg ÷ 60 min/hr'],
};

function orderMath(o: Order) {
  return `${q(o.dose, o.unit)} × ${q(o.weight, 'kg')}${conversions[o.unit][0]} ${equalsFor(o.dose, o.weight, hourlyMass(o))} ${hourly(hourlyMass(o))}`;
}

function doseStep(o: Order, conc: number, pump: string, delivered: string, deliveredPerKgHr: number): StepRow {
  const actual = deliveredPerKgHr / unitConstant(o.unit);
  const deliveredPerHour = deliveredPerKgHr * o.weight;
  const calculated = Number(actual.toPrecision(6)) === Number(o.dose.toPrecision(6)) && different(actual, o.dose)
    ? String(Number(actual.toPrecision(12))) : figure(actual);
  const difference = doseDifferenceText(o.dose, actual);
  const answer = difference && !different(parseFloat(delivered), o.dose)
    ? `${calculated} ${o.unit} (rounded to ${delivered})` : delivered;
  return {
    label: 'Delivered dose',
    math: `${strength(conc)} × ${pump} ${equalsFor(conc, deliveredPerHour)} ${hourly(deliveredPerHour)}\n` +
      `${hourly(deliveredPerHour)} ÷ ${q(o.weight, 'kg')}${conversions[o.unit][1]} ≈ ${answer}`,
    note: difference ? `Ordered ${q(o.dose, o.unit)}. Delivered ${difference}.` : undefined,
  };
}

function timingDifference(hours: number, ordered: number): string {
  const delta = (hours - ordered) * 60;
  return different(hours, ordered)
    ? `${Number(Math.abs(delta).toPrecision(2))} min ${delta < 0 ? 'shorter' : 'longer'} than the ordered ${hr(ordered)}.`
    : `Matches the ordered ${hr(ordered)}.`;
}

function runtimeStep(volume: number, pump: string, hours: number, ordered?: number): StepRow {
  return {
    label: 'Runtime',
    math: `${ml(volume)} ÷ ${pump} ≈ ${hr(hours)}`, note: ordered === undefined ? undefined : timingDifference(hours, ordered),
  };
}

function fluidStep(pump: string, weight: number, daily: string, limit?: number): StepRow {
  return {
    label: 'Daily fluid from this CRI',
    math: `${pump} × 24 hr/day ÷ ${q(weight, 'kg')} ≈ ${daily}`,
    note: limit === undefined ? undefined : `Fluid limit ${q(limit, 'mL/kg/day')}.`,
  };
}

function dilutionSteps(params: BuildParams, plan: MixturePlan, perHour: number): StepRow[] {
  const stock = plan.stockConcentrationMgPerMl;
  const planningRate = plan.desiredRateMlPerHr;
  const hours = Number(params.durationHr);
  const target = params.targetConcentrationMgMl;
  const total = plan.targetTotalVolumeMl;
  if (target !== undefined) {
    const targetLabel = params.concentrationUnit === 'mcg' ? q(target * 1000, 'mcg/mL') : strength(target);
    return [{
      label: 'Rate at the target concentration',
      math: (params.concentrationUnit === 'mcg' ? `${targetLabel} ÷ 1,000 mcg/mg ≈ ${strength(target)}\n` : '') +
        `${hourly(perHour)} ÷ ${strength(target)} ${equalsFor(perHour, target, planningRate)} ${rate(planningRate)}`,
    }, {
      label: 'Volumes before rounding',
      math: `${rate(planningRate)} × ${hr(hours)} ${equalsFor(planningRate, hours, total)} ${ml(total)} total\n` +
        `${ml(total)} × ${strength(target)} ÷ ${strength(stock)} ≈ ${ml(plan.rawStockVolumeMl)} stock drug\n` +
        `${ml(total)} − ${ml(plan.rawStockVolumeMl)} ≈ ${ml(plan.rawDiluentVolumeMl)} diluent`,
    }];
  }

  const requested = Number(params.desiredRateMlPerHr) || undefined;
  const setting = `${planningRate.toFixed(2)} mL/hr`;
  const stockPerHour = perHour / stock;
  const rows: StepRow[] = [{
    label: requested === undefined ? 'Concentration at fluid limit' : 'Concentration at target rate',
    math: (requested !== undefined && different(requested, planningRate) ? `Requested ${rate(requested)} → pump setting ${setting}\n` : '') +
      `${hourly(perHour)} ÷ ${setting} ${equalsFor(perHour, planningRate, plan.neededConcentrationMgPerMl)} ${strength(plan.neededConcentrationMgPerMl)}`,
  }];

  if (!plan.feasibleAtDesiredRate || (stockPerHour > planningRate && different(stockPerHour, planningRate))) {
    rows.push({
      label: 'Maximum dose at this rate',
      why: 'Even undiluted, the stock drug delivers less than the ordered dose at this rate.',
      math: `${hourly(perHour)} ÷ ${strength(stock)} ≈ ${rate(stockPerHour)} needed for the order\n` +
        `${strength(stock)} × ${setting} ≈ ${hourly(stock * planningRate)} at the selected rate\n` +
        `${setting} × ${hr(hours)} ≈ ${ml(total)} stock drug`,
    });
  } else {
    rows.push({
      label: 'Volumes before rounding',
      math: `${setting} × ${hr(hours)} ≈ ${ml(total)} total\n` +
        `${hourly(perHour)} × ${hr(hours)} ÷ ${strength(stock)} ≈ ${ml(plan.rawStockVolumeMl)} stock drug\n` +
        `${ml(total)} − ${ml(plan.rawStockVolumeMl)} ≈ ${ml(plan.rawDiluentVolumeMl)} diluent`,
    });
  }
  return rows;
}

function syringeStep(plan: MixturePlan, stockDraw: Draw): StepRow {
  const draws = [stockDraw];
  if (plan.rawDiluentVolumeMl > 0 || plan.snappedDiluentVolumeMl > 0) {
    draws.push({ liquid: 'Diluent', ideal: plan.rawDiluentVolumeMl, actual: plan.snappedDiluentVolumeMl,
      syringe: plan.diluentDraw.syringeLabel ?? q(plan.diluentDraw.incrementMl, 'mL increments') });
  }
  const prepared = plan.snappedDiluentVolumeMl > 0
    ? `${ml(stockDraw.actual)} stock drug + ${ml(plan.snappedDiluentVolumeMl)} diluent ${equalsFor(stockDraw.actual, plan.snappedDiluentVolumeMl, plan.finalTotalVolumeMl)} ${ml(plan.finalTotalVolumeMl)} total`
    : `${ml(stockDraw.actual)} stock drug, undiluted`;
  if (plan.optimization.method === 'fallback') {
    const stockFraction = plan.feasibleAtDesiredRate ? plan.neededConcentrationMgPerMl / plan.stockConcentrationMgPerMl : 1;
    const totalAtRatio = stockDraw.actual / stockFraction;
    return {
      label: 'Syringe draws',
      why: draws.length > 1 ? 'Round the stock drug draw first, then calculate the diluent from that volume.' : undefined,
      draws, math: `${ml(stockDraw.ideal)} stock drug → ${ml(stockDraw.actual)} on the syringe\n` +
        `${ml(stockDraw.actual)} ÷ ${figure(stockFraction)} mL stock drug/mL mixture ≈ ${ml(totalAtRatio)} mixture\n` +
        (totalAtRatio > stockDraw.actual
          ? `${ml(totalAtRatio)} − ${ml(stockDraw.actual)} ≈ ${ml(totalAtRatio - stockDraw.actual)} diluent → ${ml(plan.snappedDiluentVolumeMl)} on the syringe\n`
          : '') + prepared,
    };
  }
  const nearestStock = roundCalculatedToIncrement(stockDraw.ideal, plan.stockDraw.incrementMl);
  const nearestDiluent = roundCalculatedToIncrement(plan.rawDiluentVolumeMl, plan.diluentDraw.incrementMl);
  const nearestVolume = nearestStock + nearestDiluent;
  let note: string | undefined;
  if (different(nearestStock, stockDraw.actual) || different(nearestDiluent, plan.snappedDiluentVolumeMl)) {
    note = nearestVolume > 0
      ? `Rounding each draw separately gives ${ml(nearestStock)} stock drug and ${ml(nearestDiluent)} diluent at ${strength(nearestStock * plan.stockConcentrationMgPerMl / nearestVolume)}.`
      : 'Both draws round to zero if rounded separately.';
  }
  return {
    label: 'Syringe draws',
    why: note && draws.length > 1 ? 'The two draws are rounded together to keep the concentration close to target.' : undefined,
    draws, math: prepared, note,
  };
}

export function singleDrugSteps(params: BuildParams, result: ResultCard, stockDraw: Draw, plan?: MixturePlan, maximumSetting?: number): StepRow[] {
  const o: Order = { dose: Number(params.desiredDose), unit: params.doseUnit, weight: Number(params.p.weightKg) };
  const hours = Number(params.durationHr);
  const target = params.targetConcentrationMgMl;
  const limit = Number(params.maxFluidMlKgDay) || undefined;
  const fixedRate = Number(params.desiredRateMlPerHr) || undefined;
  const stock = plan?.stockConcentrationMgPerMl ?? result.finalConcentrationMgPerMl;
  const perHour = hourlyMass(o);
  const pump = result.pumpRateText;
  const vial = params.med!.concentration;
  const vialMicrograms = vial.units === 'mcg/mL' ? vial.value : undefined;
  const rows: StepRow[] = [{
    label: 'Ordered dose per hour',
    math: orderMath(o),
    note: vialMicrograms === undefined ? undefined : `Stock drug concentration ${q(vialMicrograms, 'mcg/mL')} ÷ 1,000 mcg/mg ${equalsFor(vialMicrograms, stock)} ${strength(stock)}.`,
  }];
  if (limit !== undefined && maximumSetting !== undefined) {
    const dailyVolume = limit * o.weight;
    const hourlyCeiling = dailyVolume / 24;
    rows.push({
      label: 'Maximum pump rate',
      why: 'The fluid limit includes the stock drug and diluent. Round down to the nearest 0.01 mL/hr.',
      math: `${q(limit, 'mL/kg/day')} × ${q(o.weight, 'kg')} ${equalsFor(limit, o.weight, dailyVolume)} ${q(dailyVolume, 'mL/day')}\n` +
        `${q(dailyVolume, 'mL/day')} ÷ 24 hr/day ${equalsFor(dailyVolume, hourlyCeiling)} ${rate(hourlyCeiling)} → pump limit ${maximumSetting.toFixed(2)} mL/hr`,
    });
  }
  if (!plan) {
    rows.push({
      label: 'Undiluted pump rate',
      why: 'Round to the nearest 0.01 mL/hr.',
      math: `${hourly(perHour)} ÷ ${strength(stock)} ≈ ${rate(perHour / stock)} → ${pump} on the pump`,
    }, {
      label: 'Stock drug draw',
      math: `${pump} × ${hr(hours)} ≈ ${ml(stockDraw.ideal)} required → ${ml(stockDraw.actual)} on the syringe`, draws: [stockDraw],
    });
  } else {
    rows.push(...dilutionSteps(params, plan, perHour), syringeStep(plan, stockDraw));
    const mass = stockDraw.actual * stock;
    rows.push({
      label: 'Prepared concentration',
      math: `${ml(stockDraw.actual)} × ${strength(stock)} ${equalsFor(stockDraw.actual, stock, mass)} ${mg(mass)}\n` +
        `${mg(mass)} ÷ ${ml(result.totalVolumeMl)} ≈ ${strength(result.finalConcentrationMgPerMl)}`,
      note: target !== undefined && different(target, result.finalConcentrationMgPerMl)
        ? `Target ${params.concentrationUnit === 'mcg' ? q(target * 1000, 'mcg/mL') : strength(target)}. Prepared ${result.finalConcentrationText}.` : undefined,
    });
    const requiredRate = `${hourly(perHour)} ÷ ${strength(result.finalConcentrationMgPerMl)} ≈ ${rate(plan.mappingRateMlPerHr)}`;
    if (fixedRate !== undefined) {
      rows.push({
        label: 'Fixed pump rate',
        math: `${requiredRate} for the ordered dose\nPump setting ${pump}`,
      });
    } else {
      const nearest = roundCalculatedPumpRate(plan.mappingRateMlPerHr);
      const capped = maximumSetting !== undefined && nearest > maximumSetting;
      rows.push({
        label: 'Pump rate after rounding the draws',
        math: `${requiredRate} → ${pump} on the pump`,
        note: capped ? `The nearest setting, ${nearest.toFixed(2)} mL/hr, exceeds the fluid limit.` : undefined,
      });
    }
  }
  rows.push(doseStep(o, result.finalConcentrationMgPerMl, pump, result.deliveredDoseText, result.finalConcentrationMgPerMl * result.pumpRateMlPerHr / o.weight),
    runtimeStep(result.totalVolumeMl, pump, result.totalVolumeMl / result.pumpRateMlPerHr, hours),
    fluidStep(pump, o.weight, result.fluidMlKgDayText, limit));
  return rows;
}

type BagDrug = { name: string; dose: number; unit: DoseUnit; stock: number; stockMcgPerMl?: number; deliveredText: string };
type BagOrder = { volume: number; weight: number; increment: number } & (
  { targetRate: number; duration?: never } | { duration: number; targetRate?: never }
);

function bagPumpStep(plan: BagPlan, bag: BagOrder): StepRow {
  const pump = rate(plan.rate);
  const runtime = `${ml(bag.volume)} ÷ ${pump} ${equalsFor(bag.volume, plan.rate, plan.hours)} ${hr(plan.hours)}`;
  if (bag.duration === undefined) {
    return {
      label: 'Pump rate and runtime',
      math: (different(bag.targetRate, plan.rate)
        ? `${rate(bag.targetRate)} rounds to ${pump} in ${rate(bag.increment)} increments.\n` : '') + runtime,
    };
  }

  const early = bag.duration - EARLY_MINUTES / 60;
  const late = bag.duration + LATE_MINUTES / 60;
  const doseGoal = `within ${DOSE_TARGET_PCT}% of its order`;
  let selection = `This is the closest finish that covers the full duration and keeps every dose ${doseGoal}.`;
  if (plan.worstErrorPct > DOSE_TARGET_PCT + 1e-9) {
    selection = `No rate in this window keeps every dose ${doseGoal}. This rate limits the largest difference to ${Number(plan.worstErrorPct.toPrecision(3))}%.`;
  } else if (plan.hours < bag.duration && different(plan.hours, bag.duration)) {
    selection = `This is the longest runtime that keeps every dose ${doseGoal}.`;
  }
  return {
    label: 'Pump rate and runtime',
    math: `${ml(bag.volume)} ÷ ${hr(bag.duration)} ≈ ${rate(bag.volume / bag.duration)} before rounding\n` +
      `Pump increments of ${rate(bag.increment)} · Runtime window ${hr(early)} to ${hr(late)}\n${runtime}`,
    note: `${timingDifference(plan.hours, bag.duration)} ${selection}`,
  };
}

export function bagSteps(plan: BagPlan, bag: BagOrder, drugs: BagDrug[]): StepRow[] {
  const pump = rate(plan.rate);
  const orders = drugs.map(d => ({ dose: d.dose, unit: d.unit, weight: bag.weight }));
  const names = drugs.map((d, i) => drugs.length === 1 ? d.name : `${i + 1}. ${d.name}`);
  const rows: StepRow[] = [
    {
      label: 'Ordered dose per hour',
      math: drugs.map((_, i) => `${names[i]} · ${orderMath(orders[i])}`).join('\n'),
    },
    bagPumpStep(plan, bag),
    {
      label: 'Stock drug volume',
      math: drugs.map((d, i) => {
        const { amount, rawDraw } = plan.drugs[i];
        const perHour = hourlyMass(orders[i]);
        const stockConversion = d.stockMcgPerMl === undefined ? '' :
          `${q(d.stockMcgPerMl, 'mcg/mL')} ÷ 1,000 mcg/mg ≈ ${strength(d.stock)}\n`;
        return `${names[i]}\n${stockConversion}${hourly(perHour)} × ${hr(plan.hours)} ${equalsFor(perHour, plan.hours, amount)} ${mg(amount)}\n` +
          `${mg(amount)} ÷ ${strength(d.stock)} ${equalsFor(amount, d.stock, rawDraw)} ${ml(rawDraw)} stock drug`;
      }).join('\n\n'),
    },
  ];
  const draws = plan.drugs.map((d, i) => {
    const syringe = d.syringe.label ?? q(d.syringe.incrementMl, 'mL increments');
    return { liquid: names[i], ideal: d.rawDraw, actual: d.draw, syringe: d.fills > 1 ? `${syringe}, ${d.fills} fills` : syringe };
  });
  const volumes = draws.map(draw => draw.actual);
  rows.push({
    label: 'Syringe draws and bag withdrawal',
    why: plan.removalMl > plan.totalDraw ? 'Round the total draw up to the next whole mL for the withdrawal.' : undefined,
    draws,
    math: (volumes.length > 1 ? `${volumes.map(ml).join(' + ')} ${equalsFor(...volumes, plan.totalDraw)} ${ml(plan.totalDraw)} total\n` : '') +
      `Remove ${ml(plan.removalMl)} from the bag before adding the ${drugs.length === 1 ? 'drug' : 'drugs'}.`,
  }, {
    label: 'Delivered dose',
    why: `Use the labeled bag volume of ${ml(bag.volume)}.`,
    math: drugs.map((d, i) => {
      const measured = plan.drugs[i];
      const check = doseStep(orders[i], measured.bagConcentrationMgMl, pump, d.deliveredText, measured.deliveredMgKgHr);
      return `${names[i]}\n${ml(measured.draw)} × ${strength(d.stock)} ÷ ${ml(bag.volume)} ≈ ${strength(measured.bagConcentrationMgMl)}\n` +
        [check.math, check.note].filter(Boolean).join('\n');
    }).join('\n\n'),
  });
  const fill = bag.volume - plan.removalMl + plan.totalDraw;
  if (different(fill, bag.volume)) {
    const hours = fill / plan.rate;
    const lines = drugs.map((d, i) => {
      const mass = plan.drugs[i].draw * d.stock;
      const dose = mass / fill * plan.rate / bag.weight / unitConstant(d.unit);
      return `${names[i]} · ${mg(mass)} ÷ ${ml(fill)} × ${pump} ÷ ${q(bag.weight, 'kg')}${conversions[d.unit][1]} ≈ ${q(dose, d.unit)}`;
    });
    rows.push({
      label: 'Dose and runtime after withdrawal',
      why: `These values assume the bag started with exactly ${ml(bag.volume)}.`,
      math: [`${ml(bag.volume)} − ${ml(plan.removalMl)} + ${ml(plan.totalDraw)} ≈ ${ml(fill)} final`,
        `${ml(fill)} ÷ ${pump} ≈ ${hr(hours)} runtime`, ...lines].join('\n'),
      note: bag.duration === undefined ? undefined : timingDifference(hours, bag.duration),
    });
  }
  rows.push(fluidStep(pump, bag.weight, q(plan.rate * 24 / bag.weight, 'mL/kg/day')));
  return rows;
}
