import type { DoseUnit } from '../definitions/types';
import { unitConstant, type MixturePlan } from '../helpers/doseMapping';
import { roundPumpRate, roundToIncrement } from '../helpers/criRounding';
import type { BagPlan } from '../helpers/drugInBag';
import type { BuildParams, ResultCard } from './criViewModel';

type Draw = { liquid: string; ideal: number; actual: number; syringe: string };
export type StepRow = { label: string; why: string; math: string; note?: string; draws?: Draw[] };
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
const different = (a: number, b: number) => Math.abs(a - b) > 8 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b));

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

function doseStep(o: Order, conc: number, pump: string, delivered: string, deliveredPerKgHr: number, name?: string): StepRow {
  const actual = deliveredPerKgHr / unitConstant(o.unit);
  const deliveredPerHour = deliveredPerKgHr * o.weight;
  const ratio = actual / o.dose;
  const delta = Math.abs(ratio - 1) * 100;
  const calculated = Number(actual.toPrecision(6)) === Number(o.dose.toPrecision(6)) && different(actual, o.dose)
    ? String(Number(actual.toPrecision(12))) : figure(actual);
  const answer = different(Number(calculated), parseFloat(delivered))
    ? `${calculated} ${o.unit} (displayed as ${delivered})` : delivered;
  const comparison = different(ratio, 1)
    ? `This is ${delta < 0.01 ? 'less than 0.01' : Number(delta.toPrecision(3))}% ${ratio > 1 ? 'above' : 'below'} the order.`
    : 'This matches the order.';
  return {
    label: name ? `Dose of ${name} using the labeled bag volume` : 'Delivered dose',
    why: `The order calls for ${hourly(hourlyMass(o))}. Multiply the strength from the proposed draws by the pump setting to check the mg delivered per hour. Divide by weight to compare in the prescribed units.`,
    math: `${strength(conc)} × ${pump} ${equalsFor(conc, deliveredPerHour)} ${hourly(deliveredPerHour)} delivered\n` +
      `${hourly(deliveredPerHour)} ÷ ${q(o.weight, 'kg')}${conversions[o.unit][1]} ≈ ${answer}`,
    note: `Ordered ${q(o.dose, o.unit)}. ${comparison}`,
  };
}

function timingDifference(hours: number, ordered: number): string {
  const delta = (hours - ordered) * 60;
  return different(hours, ordered)
    ? `About ${Number(Math.abs(delta).toPrecision(2))} min ${delta < 0 ? 'short of' : 'beyond'} the ordered ${hr(ordered)}.`
    : `Matches the ordered ${hr(ordered)}.`;
}

function runtimeStep(volume: number, pump: string, hours: number, ordered?: number): StepRow {
  return {
    label: 'How long will the preparation last?',
    why: 'The pump withdraws the same volume each hour. Divide the available volume by that hourly rate to find the time to empty.',
    math: `${ml(volume)} ÷ ${pump} ≈ ${hr(hours)}`, note: ordered === undefined ? undefined : timingDifference(hours, ordered),
  };
}

function fluidStep(pump: string, weight: number, daily: string, limit?: number): StepRow {
  return {
    label: limit === undefined ? 'How much fluid does this CRI contribute?' : 'Does the pump setting fit the fluid limit?',
    why: 'To express this infusion as mL/kg/day, scale the pump setting to 24 hours and divide by patient weight.',
    math: `${pump} × 24 hr/day ÷ ${q(weight, 'kg')} ≈ ${daily}`,
    note: limit === undefined ? undefined : `The maximum for this CRI is ${q(limit, 'mL/kg/day')}.`,
  };
}

function dilutionSteps(params: BuildParams, plan: MixturePlan, perHour: number, stockLabel?: string): StepRow[] {
  const stock = plan.stockConcentrationMgPerMl;
  const planningRate = plan.desiredRateMlPerHr;
  const hours = Number(params.durationHr);
  const target = params.targetConcentrationMgMl;
  const total = plan.targetTotalVolumeMl;
  const rows: StepRow[] = [];
  if (target !== undefined) {
    const targetLabel = params.concentrationUnit === 'mcg' ? q(target * 1000, 'mcg/mL') : strength(target);
    const stockPerMl = target / stock;
    const diluentPerMl = 1 - stockPerMl;
    rows.push({
      label: `What dilution gives the requested ${targetLabel}?`,
      why: `Consider 1 mL of finished mixture. It needs ${mg(target)} of drug. Each mL from the vial contains ${mg(stock)}, so divide the mg needed by the vial strength to find how much of that 1 mL must be stock.`,
      math: (params.concentrationUnit === 'mcg' ? `${targetLabel} ÷ 1,000 mcg/mg = ${strength(target)}\n` : '') +
        `${mg(target)} ÷ ${strength(stock)} ${equalsFor(target, stock, stockPerMl)} ${ml(stockPerMl)} stock\n` +
        `1 mL final − ${ml(stockPerMl)} stock ${equalsFor(stockPerMl, diluentPerMl)} ${ml(diluentPerMl)} diluent`,
      note: stockLabel,
    }, {
      label: 'How fast would that dilution give the hourly dose?',
      why: `Each mL at the requested strength carries ${mg(target)}. Divide the patient’s hourly requirement by the drug in each mL to find how many mL the pump would deliver per hour.`,
      math: `${hourly(perHour)} ÷ ${strength(target)} ${equalsFor(perHour, target, planningRate)} ${rate(planningRate)} at the requested strength`,
    }, {
      label: `How much stock and diluent would cover ${hr(hours)}?`,
      why: 'Rate times duration gives the total mixture volume. Scale the stock in 1 mL up to that total. The rest of the volume is diluent.',
      math: `${rate(planningRate)} × ${hr(hours)} ${equalsFor(planningRate, hours, total)} ${ml(total)} total\n` +
        `${ml(total)} × ${ml(stockPerMl)} stock per mL ${equalsFor(total, stockPerMl, plan.rawStockVolumeMl)} ${ml(plan.rawStockVolumeMl)} stock\n` +
        `${ml(total)} total − ${ml(plan.rawStockVolumeMl)} stock ${equalsFor(total, plan.rawStockVolumeMl, plan.rawDiluentVolumeMl)} ${ml(plan.rawDiluentVolumeMl)} diluent`,
    });
    return rows;
  }

  const requested = Number(params.desiredRateMlPerHr) || undefined;
  const setting = `${planningRate.toFixed(2)} mL/hr`;
  const stockPerHour = perHour / stock;
  const stockMath = `${hourly(perHour)} ÷ ${strength(stock)} ${equalsFor(perHour, stock, stockPerHour)} ${rate(stockPerHour)} of stock needed`;
  const premise = requested === undefined
    ? `Using the full ${setting} allowance leaves the most room for diluent. A slower infusion would need a stronger mixture to deliver the same hourly dose.`
    : different(requested, planningRate)
      ? `The entered target is ${rate(requested)}. Use the available setting of ${setting} to work out how much fluid carries each hour’s dose.`
      : `The entered pump rate fixes the total at ${ml(planningRate)} each hour. The drug and diluent together have to fit in that volume.`;
  if (!plan.feasibleAtDesiredRate || (stockPerHour > planningRate && different(stockPerHour, planningRate))) {
    rows.push({
      label: 'Can the stock deliver the order at this rate?',
      why: `${premise} Even undiluted stock would need more volume than the pump will deliver. Adding diluent would reduce the dose further.`,
      math: `${stockMath}\n${setting} × ${strength(stock)} ≈ ${hourly(planningRate * stock)} available with stock alone\nOrdered ${hourly(perHour)}`,
      note: stockLabel,
    }, {
      label: 'How much volume fits at the set rate?',
      why: 'At this setting, rate times duration gives the total volume available for stock.',
      math: `${setting} × ${hr(hours)} ${equalsFor(planningRate, hours, total)} ${ml(total)} total`,
    });
    return rows;
  }
  const diluentPerHour = Math.max(0, planningRate - stockPerHour);
  rows.push({
    label: requested === undefined ? 'How much dilution fits within the fluid limit?' : 'How much of each pump hour is drug and how much is diluent?',
    why: `${premise} First find how many mL of stock supply the hourly dose. Whatever volume is left can be diluent.`,
    math: `${stockMath}\n` +
      `In one hour, ${ml(planningRate)} total − ${ml(stockPerHour)} stock ${equalsFor(planningRate, stockPerHour, diluentPerHour)} ${ml(diluentPerHour)} diluent\n` +
      `${mg(perHour)} ÷ ${ml(planningRate)} ${equalsFor(perHour, planningRate, plan.neededConcentrationMgPerMl)} ${strength(plan.neededConcentrationMgPerMl)} needed`,
    note: stockLabel,
  }, {
    label: `How much stock and diluent would cover ${hr(hours)}?`,
    why: 'Each hour uses the same proportions. Multiply each hourly volume by the ordered duration to get the ideal draws.',
    math: `${rate(stockPerHour)} stock × ${hr(hours)} ${equalsFor(stockPerHour, hours, plan.rawStockVolumeMl)} ${ml(plan.rawStockVolumeMl)} stock\n` +
      `${rate(diluentPerHour)} diluent × ${hr(hours)} ${equalsFor(diluentPerHour, hours, plan.rawDiluentVolumeMl)} ${ml(plan.rawDiluentVolumeMl)} diluent\n` +
      `${ml(plan.rawStockVolumeMl)} stock + ${ml(plan.rawDiluentVolumeMl)} diluent ${equalsFor(plan.rawStockVolumeMl, plan.rawDiluentVolumeMl, total)} ${ml(total)} total`,
  });
  return rows;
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
  const vialMicrograms = vial.units === 'mcg/mL' ? vial.value : params.med!.id === 'fentanyl-50' ? stock * 1000 : undefined;
  const rows: StepRow[] = [{
    label: 'How much drug does this patient need each hour?',
    why: 'The order gives a dose for each kilogram. Multiply by this patient’s weight to find how much drug this patient needs per hour.',
    math: orderMath(o),
    note: plan ? `Prepared strength (mg/mL) × pump rate (mL/hr) must give ${hourly(perHour)} to deliver the order. A weaker mixture needs a faster rate.` : undefined,
  }];
  if (limit !== undefined && maximumSetting !== undefined) {
    const dailyVolume = limit * o.weight;
    const hourlyCeiling = dailyVolume / 24;
    const highest = `${maximumSetting.toFixed(2)} mL/hr`;
    const nextSetting = maximumSetting + 0.01;
    rows.push({
      label: 'What is the highest allowed pump setting?',
      why: 'The entered maximum is the total fluid allowed from this CRI, including the drug and the diluent. Convert the daily allowance to mL for this patient, then divide by 24 to find how much mixture can run each hour.',
      math: `${q(limit, 'mL/kg/day')} × ${q(o.weight, 'kg')} ${equalsFor(limit, o.weight, dailyVolume)} ${q(dailyVolume, 'mL/day')}\n` +
        `${q(dailyVolume, 'mL/day')} ÷ 24 hr/day ${equalsFor(dailyVolume, hourlyCeiling)} ${rate(hourlyCeiling)} maximum\nHighest setting within the limit ${highest}` +
        (fixedRate !== undefined || target !== undefined ? `\nAt that setting, ${hourly(perHour)} ÷ ${highest} ≈ ${strength(perHour / maximumSetting)} needed for the full dose.` : ''),
      note: nextSetting > maximumSetting ? `The pump uses 0.01 mL/hr increments. The next setting, ${nextSetting.toFixed(2)} mL/hr, would exceed the fluid allowance.` : undefined,
    });
  }
  const stockLabel = vialMicrograms === undefined ? undefined : `${q(vialMicrograms, 'mcg/mL')} ÷ 1,000 mcg/mg = ${strength(stock)} stock.`;
  if (!plan) {
    rows.push({
      label: 'How fast should undiluted stock run?',
      why: `Each mL straight from the vial supplies ${mg(stock)}. Divide the hourly requirement by the vial strength to find the mL needed each hour.`,
      math: `${hourly(perHour)} ÷ ${strength(stock)} ≈ ${rate(perHour / stock)}\nPump setting ${pump}`, note: stockLabel,
    }, {
      label: 'How much stock will the pump use?',
      why: 'Multiply the pump setting by the ordered hours. Use the marked syringe volume to check how long the draw will last.',
      math: `${pump} × ${hr(hours)} ≈ ${ml(stockDraw.ideal)}`, draws: [stockDraw],
    });
  } else {
    rows.push(...dilutionSteps(params, plan, perHour, stockLabel));
    const draws = [stockDraw];
    if (plan.rawDiluentVolumeMl > 0 || plan.snappedDiluentVolumeMl > 0) {
      draws.push({ liquid: 'Diluent', ideal: plan.rawDiluentVolumeMl, actual: plan.snappedDiluentVolumeMl,
        syringe: plan.diluentDraw.syringeLabel ?? q(plan.diluentDraw.incrementMl, 'mL increments') });
    }
    const nearestStock = roundToIncrement(plan.rawStockVolumeMl, plan.stockDraw.incrementMl);
    const nearestDiluent = roundToIncrement(plan.rawDiluentVolumeMl, plan.diluentDraw.incrementMl);
    let drawComparison: string | undefined;
    if (different(nearestStock, stockDraw.actual) || different(nearestDiluent, plan.snappedDiluentVolumeMl)) {
      const nearestVolume = nearestStock + nearestDiluent;
      const targetStrength = Math.min(stock, plan.neededConcentrationMgPerMl);
      const nearest = nearestVolume > 0
        ? `Rounding each draw separately gives ${ml(nearestStock)} stock + ${ml(nearestDiluent)} diluent at ${strength(nearestStock * stock / nearestVolume)}.`
        : 'Rounding both draws separately would leave the syringe empty.';
      drawComparison = `${nearest} The proposed draws give ${strength(result.finalConcentrationMgPerMl)} for a target of ${strength(targetStrength)}. At ${pump} they last ${hr(result.totalVolumeMl / result.pumpRateMlPerHr)}. ${timingDifference(result.totalVolumeMl / result.pumpRateMlPerHr, hours)}`;
    }
    rows.push({
      label: 'Which volumes can be drawn on the syringes?',
      why: draws.length > 1
        ? 'Both draws must land on syringe marks. Choose the marks together because the proportion of stock sets the strength and the total volume determines how long the pump can run.'
        : 'With stock alone, the syringe mark determines the volume available for the infusion.',
      draws, math: `${ml(stockDraw.actual)} stock + ${ml(plan.snappedDiluentVolumeMl)} diluent = ${ml(result.totalVolumeMl)} prepared`, note: drawComparison,
    }, {
      label: 'What strength do those draws produce?',
      why: 'Only the stock adds drug. Multiply its drawn volume by the vial strength to find the mg present, then divide by the entire prepared volume to find the mg in each mL.',
      math: `${ml(stockDraw.actual)} × ${strength(stock)} ${equalsFor(stockDraw.actual, stock, stockDraw.actual * stock)} ${mg(stockDraw.actual * stock)}\n${mg(stockDraw.actual * stock)} ÷ ${ml(result.totalVolumeMl)} ≈ ${strength(result.finalConcentrationMgPerMl)}`,
      note: target !== undefined ? `Requested ${params.concentrationUnit === 'mcg' ? q(target * 1000, 'mcg/mL') : strength(target)}. Prepared ${result.finalConcentrationText}.`
        : `Delivering the ordered dose at ${rate(plan.desiredRateMlPerHr)} would require ${strength(plan.neededConcentrationMgPerMl)}.`,
    });
    if (fixedRate === undefined) {
      const exceedsCap = maximumSetting !== undefined && roundPumpRate(plan.mappingRateMlPerHr) > maximumSetting;
      rows.push({
        label: 'What rate does the prepared dilution require?',
        why: `The patient still needs ${hourly(perHour)}. Now each mL carries ${mg(result.finalConcentrationMgPerMl)}, so divide the same hourly dose by this prepared strength to find the rate.`,
        math: `${hourly(perHour)} ÷ ${strength(result.finalConcentrationMgPerMl)} ≈ ${rate(plan.mappingRateMlPerHr)}\nPump setting ${pump}`,
        note: exceedsCap ? `The nearest setting of ${roundPumpRate(plan.mappingRateMlPerHr).toFixed(2)} mL/hr exceeds the fluid limit. The dose check below uses the allowed ${pump}.` : undefined,
      });
    }
  }
  rows.push(doseStep(o, result.finalConcentrationMgPerMl, pump, result.deliveredDoseText, result.finalConcentrationMgPerMl * result.pumpRateMlPerHr / o.weight),
    runtimeStep(result.totalVolumeMl, pump, result.totalVolumeMl / result.pumpRateMlPerHr, hours),
    fluidStep(pump, o.weight, result.fluidMlKgDayText, limit));
  return rows;
}

type BagDrug = { name: string; dose: number; unit: DoseUnit; stock: number; deliveredText: string };
type BagOrder = { volume: number; weight: number; increment: number; removed: number; targetRate?: number; duration?: number };

export function bagSteps(plan: BagPlan, bag: BagOrder, drugs: BagDrug[]): StepRow[] {
  const pump = rate(plan.rate);
  const orders = drugs.map(d => ({ dose: d.dose, unit: d.unit, weight: bag.weight }));
  const rows: StepRow[] = [{
    label: 'How much of each drug does this patient need per hour?',
    why: 'Each order is per kilogram. Multiply by patient weight and express each drug in mg per hour so both the stock draw and the pump delivery can be checked.',
    math: drugs.map((d, i) => `${d.name} · ${orderMath(orders[i])}`).join('\n'),
  }];
  if (bag.duration !== undefined) {
    const idealRate = bag.volume / bag.duration;
    const nearest = roundToIncrement(idealRate, bag.increment);
    let rateComparison: string | undefined;
    if (nearest > 0 && different(nearest, plan.rate)) {
      const doseAgreement = plan.worstErrorPct < 1e-10 ? 'each drug delivers its ordered dose'
        : `the largest difference from an ordered dose is ${Number(plan.worstErrorPct.toPrecision(3))}%`;
      rateComparison = `At ${rate(nearest)} the labeled volume would last ${hr(bag.volume / nearest)}. At ${pump} it lasts ${hr(plan.hours)}, and ${doseAgreement} with the proposed mixture.`;
    }
    rows.push({
      label: 'Which pump setting will use the bag over the ordered time?',
      why: 'Dividing bag volume by ordered hours gives a starting rate. All the drugs share one pump. Check the proposed setting against both the time to empty and the dose it delivers for each drug.',
      math: `${ml(bag.volume)} ÷ ${hr(bag.duration)} ≈ ${rate(idealRate)} for the requested time\nProposed setting ${pump} (${rate(bag.increment)} increments)`,
      note: rateComparison,
    });
  }
  const runtime = runtimeStep(bag.volume, pump, plan.hours, bag.duration);
  rows.push({ ...runtime, label: 'How many hours does the labeled bag volume cover?',
    why: `All the drugs run together at ${pump}${bag.targetRate !== undefined ? ' for this rate order' : ''}. Divide the labeled bag volume by that setting to find the time each drug draw must cover.`,
    note: bag.targetRate !== undefined && different(bag.targetRate, plan.rate)
      ? `Requested ${rate(bag.targetRate)}. The pump uses ${rate(bag.increment)} increments.` : runtime.note });
  const draws = drugs.map((d, i) => {
    const measured = plan.drugs[i];
    const neededPerHour = hourlyMass(orders[i]);
    const targetStrength = neededPerHour / plan.rate;
    rows.push({
      label: `What strength of ${d.name} is needed in this bag?`,
      why: `Each ${ml(plan.rate)} of mixture must carry one hour’s dose of this drug. Divide that dose by the hourly volume to find the target strength. Scale it to the whole bag, then use the vial strength to find the stock volume.`,
      math: `${hourly(neededPerHour)} ÷ ${pump} ${equalsFor(neededPerHour, plan.rate, targetStrength)} ${strength(targetStrength)} needed\n` +
        `${strength(targetStrength)} × ${ml(bag.volume)} ${equalsFor(targetStrength, bag.volume, measured.amount)} ${mg(measured.amount)} needed\n` +
        `${mg(measured.amount)} ÷ ${strength(d.stock)} ${equalsFor(measured.amount, d.stock, measured.rawDraw)} ${ml(measured.rawDraw)} stock`,
    });
    return { liquid: d.name, ideal: measured.rawDraw, actual: measured.draw, syringe: measured.syringe.label ?? q(measured.syringe.incrementMl, 'mL increments') };
  });
  const fill = bag.volume - bag.removed + plan.totalDraw;
  rows.push({
    label: 'How much fluid is withdrawn before the drugs go in?',
    why: 'The drugs add volume to the bag. Add their measurable draws to find how much they displace. The preparation rounds the withdrawal up to a whole mL.',
    draws, math: `${draws.map(d => ml(d.actual)).join(' + ')} = ${ml(plan.totalDraw)} added\nWithdraw ${ml(bag.removed)} from the bag.`,
    note: bag.removed > bag.volume ? `The proposed withdrawal exceeds the labeled ${ml(bag.volume)} bag volume.`
      : `The calculator assumes ${ml(bag.volume)} after mixing. The bag label alone gives an estimate. To verify this bag, use its measured final volume in both the dose and runtime equations.`,
  });
  drugs.forEach((d, i) => {
    const measured = plan.drugs[i];
    const check = doseStep(orders[i], measured.bagConcentrationMgMl, pump, d.deliveredText, measured.deliveredMgKgHr, d.name);
    rows.push({ ...check,
      why: 'Multiply the drawn mL by the vial strength to find the mg added. Divide by the labeled bag volume to get the strength in each mL, then use the pump rate and weight to check the dose.',
      math: `${ml(measured.draw)} × ${strength(d.stock)} ≈ ${mg(measured.draw * d.stock)}\n${mg(measured.draw * d.stock)} ÷ ${ml(bag.volume)} ≈ ${strength(measured.bagConcentrationMgMl)}\n${check.math}`,
    });
  });
  if (bag.removed <= bag.volume && different(fill, bag.volume)) {
    const hours = fill / plan.rate;
    const lines = drugs.map((d, i) => {
      const mass = plan.drugs[i].draw * d.stock;
      const dose = mass / fill * plan.rate / bag.weight / unitConstant(d.unit);
      return `${d.name} · ${mg(mass)} ÷ ${ml(fill)} × ${pump} ÷ ${q(bag.weight, 'kg')}${conversions[d.unit][1]} ≈ ${q(dose, d.unit)}`;
    });
    rows.push({
      label: `What if the bag started with exactly ${ml(bag.volume)}?`,
      why: `After withdrawing ${ml(bag.removed)} and adding ${ml(plan.totalDraw)}, that bag would contain ${ml(fill)}. The drug amounts stay the same. Use this final volume to check both time to empty and dose.`,
      math: [`${ml(fill)} ÷ ${pump} ≈ ${hr(hours)}`, ...lines].join('\n'),
      note: bag.duration === undefined ? undefined : timingDifference(hours, bag.duration),
    });
  }
  rows.push(fluidStep(pump, bag.weight, q(plan.rate * 24 / bag.weight, 'mL/kg/day')));
  return rows;
}
