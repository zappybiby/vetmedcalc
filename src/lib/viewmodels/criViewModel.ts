import type { Patient } from '../stores/patient';
import type { MedicationDef } from '../definitions/types';
import { SYRINGES } from '../definitions';
import { chooseSyringeForVolume, computeMixturePlan, normalizeConcToMgPerMl, unitConstant, type DoseUnit } from '../helpers/doseMapping';
import { criValuesDiffer, doseDifferenceText, formatCriValue as fmt, maxPumpRateForFluidLimit, roundCalculatedPumpRate, roundCalculatedToIncrement, roundPumpRate } from '../helpers/criRounding';

import { singleDrugSteps, type StepRow } from './criWalkthrough';

export type { StepRow } from './criWalkthrough';
export type VMAlert = { severity: 'warn' | 'info'; message: string };

export type DrawCard = ({ kind: 'stock'; massMg: number } | { kind: 'diluent' }) & {
  title: string;
  volumeMl: number;
  volumeText: string; // e.g. "12.30 mL"
  syringeText?: string; // e.g. "3 cc (0.1 mL increment)"
  tickText?: string; // optional: prefer showing ticks via label; omit to avoid duplication
  fills?: number; // omit or 1 to hide in UI
};

export type ResultCard = {
  title: string;
  totalVolumeMl: number;
  totalVolumeText: string;
  finalConcentrationMgPerMl: number;
  finalConcentrationText: string;
  concentrationNoteText?: string;
  pumpRateMlPerHr: number;
  pumpRateText: string;
  pumpRateNoteText?: string;
  deliveredDoseText: string;
  deliveredMgPerHrText: string;
  deliveredMgPerKgHrText: string;
  fluidMlKgDayText: string;
  doseNoteText?: string;
  runtimeText: string;
  runtimeNoteText?: string;
};

export type StepByStep = {
  method: string;
  rows: StepRow[];
};

export type CRIViewModel = {
  mode: 'stock' | 'dilution';
  alerts: VMAlert[];
  drawCards: DrawCard[];
  resultCard: ResultCard;
  stepByStep: StepByStep;
};

export type BuildParams = {
  targetConcentrationMgMl?: number;
  concentrationUnit?: 'mg' | 'mcg';
  maxFluidMlKgDay?: number | '';
  p: Patient;
  med?: MedicationDef;
  desiredDose: number | '';
  doseUnit: DoseUnit;
  durationHr: number | '';
  desiredRateMlPerHr: number | '';
};

// ---------- utilities ----------

// ---------- builder ----------

function concise(value: number) {
  return String(Number(value.toPrecision(6)));
}

function optionalNumber(value: number | '' | undefined) {
  return value == null || value === '' ? undefined : value;
}

function concentrationText(value: number, unit: BuildParams['concentrationUnit']) {
  return unit === 'mcg' ? `${fmt(value * 1000, 4)} mcg/mL` : `${fmt(value, 4)} mg/mL`;
}

function buildResultCard(volume: number, concentration: number, pumpRate: number, params: BuildParams): ResultCard | null {
  const weightKg = Number(params.p.weightKg);
  const mgPerHr = concentration * pumpRate;
  const mgPerKgHr = mgPerHr / weightKg;
  const actualDose = mgPerKgHr / unitConstant(params.doseUnit);
  const actualFluid = pumpRate * 24 / weightKg;
  const runtime = volume / pumpRate;
  if (![mgPerHr, mgPerKgHr, actualDose, actualFluid, runtime].every(n => Number.isFinite(n) && n > 0)) return null;
  if (!Number.isSafeInteger(Math.round(pumpRate * 100))) return null;
  if (params.concentrationUnit === 'mcg' && !Number.isFinite(concentration * 1000)) return null;
  const deliveredDoseText = `${fmt(actualDose, 3)} ${params.doseUnit}`;
  const doseDifference = doseDifferenceText(Number(params.desiredDose), actualDose);
  const prescribedDoseText = `${fmt(Number(params.desiredDose), 3)} ${params.doseUnit}`;
  const targetStrength = params.targetConcentrationMgMl;
  const strengthDifference = targetStrength === undefined ? undefined : doseDifferenceText(targetStrength, concentration);
  const duration = Number(params.durationHr);
  const delta = runtime - duration;
  const timeDifference = Math.abs(delta) >= 1 ? `${fmt(Math.abs(delta))} hr` : `${fmt(Math.abs(delta) * 60, 1)} min`;
  return {
    title: 'Result',
    totalVolumeMl: volume,
    totalVolumeText: `${volume.toFixed(2)} mL`,
    finalConcentrationMgPerMl: concentration,
    finalConcentrationText: concentrationText(concentration, params.concentrationUnit),
    concentrationNoteText: strengthDifference && targetStrength !== undefined
      ? `target ${concentrationText(targetStrength, params.concentrationUnit)} · ${strengthDifference}` : undefined,
    pumpRateMlPerHr: pumpRate,
    pumpRateText: `${pumpRate.toFixed(2)} mL/hr`,
    deliveredDoseText,
    deliveredMgPerHrText: `${fmt(mgPerHr, 3)} mg/hr`,
    deliveredMgPerKgHrText: `${fmt(mgPerKgHr, 3)} mg/kg/hr`,
    fluidMlKgDayText: `${fmt(actualFluid)} mL/kg/day`,
    doseNoteText: doseDifference ? `target ${prescribedDoseText} · ${doseDifference}` : undefined,
    runtimeText: `${fmt(runtime)} hr`,
    runtimeNoteText: criValuesDiffer(runtime, duration)
      ? `target ${fmt(duration)} hr · ${timeDifference} ${delta > 0 ? 'longer' : 'shorter'}` : undefined,
  };
}

const zeroPumpRateError = { error: 'The pump rate rounds to 0.00 mL/hr at 0.01 mL/hr increments.' };
const outOfRange = { error: 'The entered values exceed the calculation range.' };

function equipmentAlerts(idealRate: number, card: ResultCard, draws: DrawCard[], idealStock: number, stockIncrement: number): VMAlert[] {
  const alerts: VMAlert[] = [];
  if (idealRate < 0.01 && criValuesDiffer(idealRate, 0.01)) {
    alerts.push({ severity: 'warn', message: `The ordered dose would require ${concise(idealRate)} mL/hr with this preparation, below the first pump setting of 0.01 mL/hr. At ${card.pumpRateText} it delivers ${card.deliveredDoseText}.` });
  }
  if (idealStock < stockIncrement && criValuesDiffer(idealStock, stockIncrement)) {
    alerts.push({ severity: 'warn', message: `The calculated stock drug draw of ${concise(idealStock)} mL is below the first syringe mark of ${stockIncrement} mL. Draw ${draws[0].volumeText}.` });
  }
  for (const draw of draws) {
    if (draw.fills) alerts.push({ severity: 'info', message: `${draw.volumeText} of ${draw.kind === 'stock' ? 'stock drug' : 'diluent'} requires ${draw.fills} syringe fills (${draw.syringeText}).` });
  }
  return alerts;
}

export function buildCRIViewModel(params: BuildParams): CRIViewModel | { error: string } | null {
  const { p, med, desiredDose, doseUnit, durationHr, targetConcentrationMgMl } = params;
  const weightKg = Number(p.weightKg);
  if (!med || p.weightKg == null || optionalNumber(desiredDose) === undefined || optionalNumber(durationHr) === undefined) return null;
  const rateTarget = optionalNumber(params.desiredRateMlPerHr);
  const fluidLimit = optionalNumber(params.maxFluidMlKgDay);
  for (const [name, value] of [
    ['Patient weight', weightKg], ['Dose', Number(desiredDose)], ['Duration', Number(durationHr)],
    ['Target rate', rateTarget], ['Target concentration', targetConcentrationMgMl], ['Max fluid rate', fluidLimit],
  ] as const) {
    if (value !== undefined && !(Number.isFinite(value) && value > 0)) return { error: `${name} must be greater than zero.` };
  }
  if (rateTarget !== undefined && targetConcentrationMgMl !== undefined) return { error: 'Choose either a target rate or a target concentration.' };

  const dosePerKgHr = unitConstant(doseUnit) * Number(desiredDose); // mg/kg/hr
  const massPerHour = dosePerKgHr * weightKg;
  const stock = normalizeConcToMgPerMl(med.concentration);
  if (!Number.isFinite(stock) || stock <= 0) return { error: 'Stock drug concentration must be a finite number greater than zero.' };
  if (!Number.isFinite(massPerHour) || massPerHour <= 0) return outOfRange;
  // ---------- Stock-only path ----------
  if (rateTarget === undefined && targetConcentrationMgMl === undefined && fluidLimit === undefined) {
    const idealRate = massPerHour / stock;
    const rateMlHr = roundCalculatedPumpRate(idealRate);
    if (rateMlHr === 0) return zeroPumpRateError;
    const targetVol = rateMlHr * Number(durationHr);
    if (!Number.isFinite(targetVol)) return outOfRange;
    const syr = chooseSyringeForVolume(targetVol, SYRINGES);
    const drawVol = roundCalculatedToIncrement(targetVol, syr.incrementMl);
    if (drawVol === 0) return { error: `The stock drug draw rounds to 0 mL on a syringe with ${syr.incrementMl} mL increments.` };
    const fills = Math.ceil(drawVol / syr.sizeCc);
    if (!Number.isFinite(drawVol * stock) || !Number.isSafeInteger(Math.round(drawVol / syr.incrementMl))) return outOfRange;

    // Summary cards
    const syringeText = syr.label ?? `${syr.sizeCc} cc`;
    const syringeHasIncrementInfo = syringeText.toLowerCase().includes('increment');
    const drawCard: DrawCard = {
      kind: 'stock',
      title: 'Stock drug to draw up',
      volumeMl: drawVol,
      massMg: drawVol * stock,
      volumeText: `${fmt(drawVol, 2)} mL`,
      syringeText,
      tickText: syringeHasIncrementInfo ? undefined : `${syr.incrementMl} mL increment`,
      fills: fills > 1 ? fills : undefined,
    };

    const resultCard = buildResultCard(drawVol, stock, rateMlHr, params);
    if (!resultCard) return outOfRange;
    const stepRows = singleDrugSteps(params, resultCard, {
      liquid: med.name, ideal: targetVol, actual: drawVol, syringe: syringeText,
    });
    return { mode: 'stock', alerts: equipmentAlerts(idealRate, resultCard, [drawCard], targetVol, syr.incrementMl),
      drawCards: [drawCard], resultCard, stepByStep: { method: 'Undiluted stock drug', rows: stepRows } };
  }

  // ---------- Dilution path ----------
  const limitRate = fluidLimit === undefined ? undefined : fluidLimit * weightKg / 24;
  const minConcentration = limitRate === undefined ? undefined : massPerHour / limitRate;
  const requestedRate = targetConcentrationMgMl !== undefined ? massPerHour / targetConcentrationMgMl : rateTarget ?? limitRate!;
  const quantities = [requestedRate, requestedRate * Number(durationHr)];
  if (limitRate !== undefined) quantities.push(limitRate, minConcentration!);
  if (!quantities.every(n => Number.isFinite(n) && n > 0)) {
    return outOfRange;
  }
  if (minConcentration !== undefined && minConcentration > stock * (1 + 8 * Number.EPSILON)) {
    return { error: `Even undiluted stock drug requires ${concise(massPerHour / stock)} mL/hr. The fluid limit allows ${concise(limitRate!)} mL/hr for this CRI.` };
  }
  if (targetConcentrationMgMl !== undefined && targetConcentrationMgMl > stock && criValuesDiffer(targetConcentrationMgMl, stock)) {
    return { error: `Target concentration exceeds the stock drug concentration of ${concise(stock)} mg/mL.` };
  }
  if (limitRate !== undefined && requestedRate > limitRate * (1 + 8 * Number.EPSILON)) {
    return { error: `The target requires ${concise(requestedRate)} mL/hr. The fluid limit allows ${concise(limitRate)} mL/hr and requires at least ${concise(minConcentration!)} mg/mL at this dose.` };
  }
  const maxPumpSetting = fluidLimit === undefined ? undefined : maxPumpRateForFluidLimit(fluidLimit, weightKg);
  if (maxPumpSetting === 0) return { error: 'The fluid limit allows less than 0.01 mL/hr.' };
  const planningRate = targetConcentrationMgMl === undefined ? roundPumpRate(requestedRate, maxPumpSetting) : requestedRate;
  if (planningRate === 0) return zeroPumpRateError;
  const plan = computeMixturePlan({
    weightKg,
    medication: med,
    desiredDose: Number(desiredDose),
    doseUnit,
    desiredRateMlPerHr: planningRate,
    minConcentrationMgPerMl: minConcentration,
    desiredDurationHr: Number(durationHr),
    syringes: SYRINGES,
  });

  if (plan.snappedStockVolumeMl === 0) {
    return { error: `The stock drug draw rounds to 0 mL on a syringe with ${plan.stockDraw.incrementMl} mL increments.` };
  }
  if (![plan.neededConcentrationMgPerMl, plan.snappedStockVolumeMl * stock, plan.finalTotalVolumeMl, plan.chosenConcentrationMgPerMl, plan.mappingRateMlPerHr]
    .every(n => Number.isFinite(n) && n > 0)) return outOfRange;
  if (![plan.stockDraw, plan.diluentDraw].every(draw => Number.isSafeInteger(Math.round(draw.volumeMl / draw.incrementMl)))) return outOfRange;
  const preparedStrength = plan.chosenConcentrationMgPerMl;
  if (minConcentration !== undefined && preparedStrength < minConcentration && criValuesDiffer(preparedStrength, minConcentration)) {
    return { error: `With the available syringe marks the preparation would require ${concise(plan.mappingRateMlPerHr)} mL/hr for the order. The fluid limit allows ${concise(limitRate!)} mL/hr.` };
  }
  const pumpRate = rateTarget === undefined ? roundCalculatedPumpRate(plan.mappingRateMlPerHr, maxPumpSetting) : planningRate;
  if (pumpRate === 0) return zeroPumpRateError;
  const resultCard = buildResultCard(plan.finalTotalVolumeMl, plan.chosenConcentrationMgPerMl, pumpRate, params);
  if (!resultCard) return outOfRange;

  const drawCards: DrawCard[] = [
    {
      kind: 'stock',
      title: 'Stock drug to draw up',
      volumeMl: plan.snappedStockVolumeMl,
      massMg: plan.snappedStockVolumeMl * stock,
      volumeText: `${fmt(plan.snappedStockVolumeMl, 2)} mL`,
      syringeText: plan.stockDraw.syringeLabel ?? `${plan.stockDraw.syringeSizeMl} cc`,
      fills: plan.stockDraw.fills > 1 ? plan.stockDraw.fills : undefined,
    },
  ];
  if (plan.snappedDiluentVolumeMl > 0) {
    drawCards.push({
      kind: 'diluent',
      title: 'Diluent to draw up',
      volumeMl: plan.snappedDiluentVolumeMl,
      volumeText: `${fmt(plan.snappedDiluentVolumeMl, 2)} mL`,
      syringeText: plan.diluentDraw.syringeLabel ?? `${plan.diluentDraw.syringeSizeMl} cc`,
      fills: plan.diluentDraw.fills > 1 ? plan.diluentDraw.fills : undefined,
    });
  }

  const alerts = equipmentAlerts(plan.mappingRateMlPerHr, resultCard, drawCards, plan.rawStockVolumeMl, plan.stockDraw.incrementMl);
  if (!plan.feasibleAtDesiredRate) {
    alerts.push({ severity: 'warn', message: `Even undiluted stock drug would require ${concise(massPerHour / stock)} mL/hr for the ordered dose. At ${resultCard.pumpRateText} it delivers ${resultCard.deliveredDoseText}.` });
  }
  const nearestSetting = rateTarget === undefined ? roundCalculatedPumpRate(plan.mappingRateMlPerHr) : roundPumpRate(rateTarget);
  if (maxPumpSetting !== undefined && nearestSetting > maxPumpSetting) {
    alerts.push({ severity: 'info', message: `The nearest pump setting of ${nearestSetting.toFixed(2)} mL/hr exceeds the fluid limit. Using ${resultCard.pumpRateText} delivers ${resultCard.deliveredDoseText}.` });
  } else if (rateTarget !== undefined && criValuesDiffer(rateTarget, pumpRate)) {
    resultCard.pumpRateNoteText = `Requested ${rateTarget} mL/hr · pump increment 0.01 mL/hr`;
  }

  const stepRows = singleDrugSteps(params, resultCard, {
    liquid: med.name, ideal: plan.rawStockVolumeMl, actual: plan.snappedStockVolumeMl, syringe: drawCards[0].syringeText!,
  }, plan, maxPumpSetting);
  const targetMethod = targetConcentrationMgMl !== undefined ? 'Target concentration' : 'Target pump rate';
  const method = fluidLimit === undefined ? targetMethod
    : targetConcentrationMgMl === undefined && rateTarget === undefined ? 'Fluid limit only' : `${targetMethod} · fluid limit`;
  return { mode: 'dilution', alerts, drawCards, resultCard, stepByStep: { method, rows: stepRows } };
}
