import type { Patient } from '../stores/patient';
import type { MedicationDef } from '../definitions/types';
import { SYRINGES } from '../definitions';
import { chooseSyringeForVolume, computeMixturePlan, normalizeConcToMgPerMl, unitConstant, type DoseUnit } from '../helpers/doseMapping';
import { formatCriValue as fmt, maxPumpRateForFluidLimit, roundPumpRate, roundToIncrement } from '../helpers/criRounding';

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
  pumpRateMlPerHr: number;
  pumpRateText: string;
  deliveredDoseText: string;
  deliveredMgPerHrText: string;
  deliveredMgPerKgHrText: string;
  fluidMlKgDayText: string;
  doseNoteText?: string;
  runtimeText: string;
  runtimeNoteText?: string;
};

export type StepRow = {
  label: string;
  math: string;
};

export type StepByStep = {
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

function classifyWarning(msg: string): VMAlert['severity'] {
  const m = msg.toLowerCase();
  if (m.startsWith('stock too weak')) return 'warn';
  if (m.includes('exceeds tolerance')) return 'info';
  if (m.includes('requires') && m.includes('fills')) return 'info';
  if (m.startsWith('used simple rounding')) return 'info';
  return 'info';
}

function convertMgPerKgHr(value: number, unit: DoseUnit): number {
  switch (unit) {
    case 'mg/kg/day':
      return value * 24;
    case 'mcg/kg/hr':
      return value * 1000;
    case 'mcg/kg/min':
      return (value * 1000) / 60;
    case 'mg/kg/min':
      return value / 60;
    case 'mg/kg/hr':
    default:
      return value;
  }
}

function doseToMgKgHrMath(dose: number, unit: DoseUnit): string {
  const result = unitConstant(unit) * dose;
  switch (unit) {
    case 'mg/kg/hr':
      return `Dose_mg/kg/hr = Dose = ${fmt(dose, 3)} mg/kg/hr`;
    case 'mg/kg/min':
      return `Dose_mg/kg/hr = Dose × 60 = ${fmt(dose, 3)} × 60 = ${fmt(result, 4)} mg/kg/hr`;
    case 'mg/kg/day':
      return `Dose_mg/kg/hr = Dose ÷ 24 = ${fmt(dose, 3)} ÷ 24 = ${fmt(result, 4)} mg/kg/hr`;
    case 'mcg/kg/hr':
      return `Dose_mg/kg/hr = Dose ÷ 1000 = ${fmt(dose, 3)} ÷ 1000 = ${fmt(result, 4)} mg/kg/hr`;
    case 'mcg/kg/min':
    default:
      return `Dose_mg/kg/hr = Dose × 60 ÷ 1000 = ${fmt(dose, 3)} × 60 ÷ 1000 = ${fmt(result, 4)} mg/kg/hr`;
  }
}

// ---------- builder ----------

function concise(value: number) {
  return String(Number(value.toPrecision(6)));
}

function optionalNumber(value: number | '' | undefined) {
  return value == null || value === '' ? undefined : value;
}

function buildResultCard(volume: number, concentration: number, pumpRate: number, params: BuildParams): ResultCard {
  const weightKg = Number(params.p.weightKg);
  const mgPerHr = concentration * pumpRate;
  const mgPerKgHr = mgPerHr / weightKg;
  const actualDose = convertMgPerKgHr(mgPerKgHr, params.doseUnit);
  const deliveredDoseText = `${fmt(actualDose, 3)} ${params.doseUnit}`;
  const prescribedDoseText = `${fmt(Number(params.desiredDose), 3)} ${params.doseUnit}`;
  const runtime = volume / pumpRate;
  const duration = Number(params.durationHr);
  const delta = runtime - duration;
  return {
    title: 'Result',
    totalVolumeMl: volume,
    totalVolumeText: `${volume.toFixed(2)} mL`,
    finalConcentrationMgPerMl: concentration,
    finalConcentrationText: params.concentrationUnit === 'mcg'
      ? `${fmt(concentration * 1000, 4)} mcg/mL`
      : `${fmt(concentration, 4)} mg/mL`,
    pumpRateMlPerHr: pumpRate,
    pumpRateText: `${pumpRate.toFixed(2)} mL/hr`,
    deliveredDoseText,
    deliveredMgPerHrText: `${fmt(mgPerHr, 3)} mg/hr`,
    deliveredMgPerKgHrText: `${fmt(mgPerKgHr, 3)} mg/kg/hr`,
    fluidMlKgDayText: `${fmt(pumpRate * 24 / weightKg)} mL/kg/day`,
    doseNoteText: deliveredDoseText !== prescribedDoseText ? `target ${prescribedDoseText}` : undefined,
    runtimeText: `${fmt(runtime)} hr`,
    runtimeNoteText: Math.abs(delta) >= 0.05 ? `target ${fmt(duration)} hr · ${delta >= 0 ? '+' : ''}${fmt(delta)} hr` : undefined,
  };
}

function deliverySteps(result: ResultCard, weightKg: number, unit: DoseUnit): StepRow[] {
  const dose = unit === 'mg/kg/hr' ? result.deliveredDoseText : `${result.deliveredMgPerKgHrText} (= ${result.deliveredDoseText})`;
  const rows = [{
    label: 'Delivered dose',
    math: `Dose = (C_final × r) ÷ W = (${concise(result.finalConcentrationMgPerMl)} mg/mL × ${result.pumpRateText}) ÷ ${fmt(weightKg)} kg = ${dose}`,
  }];
  if (result.runtimeNoteText) rows.push({
    label: 'Actual runtime',
    math: `T = V ÷ r = ${result.totalVolumeText} ÷ ${result.pumpRateText} = ${result.runtimeText}`,
  });
  return rows;
}

const zeroPumpRateError = { error: 'The pump rate rounds to 0.00 mL/hr at 0.01 mL/hr increments.' };

export function buildCRIViewModel(params: BuildParams): CRIViewModel | { error: string } | null {
  const { p, med, desiredDose, doseUnit, durationHr, targetConcentrationMgMl } = params;
  const weightKg = Number(p.weightKg);
  if (!med || ![weightKg, Number(desiredDose), Number(durationHr)].every(n => Number.isFinite(n) && n > 0)) return null;
  const rateTarget = optionalNumber(params.desiredRateMlPerHr);
  const fluidLimit = optionalNumber(params.maxFluidMlKgDay);
  for (const [name, value] of [
    ['Target rate', rateTarget], ['Target concentration', targetConcentrationMgMl], ['Max fluid rate', fluidLimit],
  ] as const) {
    if (value !== undefined && !(Number.isFinite(value) && value > 0)) return { error: `${name} must be greater than zero.` };
  }

  const dosePerKgHr = unitConstant(doseUnit) * Number(desiredDose); // mg/kg/hr
  const massPerHour = dosePerKgHr * weightKg;
  const stock = normalizeConcToMgPerMl(med.concentration);
  if (![massPerHour, stock].every(n => Number.isFinite(n) && n > 0)) return { error: 'The entered values exceed the calculation range.' };
  // ---------- Stock-only path ----------
  if (rateTarget === undefined && targetConcentrationMgMl === undefined && fluidLimit === undefined) {
    const idealRate = massPerHour / stock;
    const rateMlHr = roundPumpRate(idealRate);
    if (rateMlHr === 0) return zeroPumpRateError;
    const targetVol = rateMlHr * Number(durationHr);
    if (!Number.isFinite(targetVol)) return { error: 'The entered values exceed the calculation range.' };
    const syr = chooseSyringeForVolume(targetVol, SYRINGES);
    const drawVol = roundToIncrement(targetVol, syr.incrementMl);
    if (drawVol === 0) return { error: `The stock draw rounds to 0 mL on a syringe with ${syr.incrementMl} mL increments.` };
    const fills = Math.ceil(drawVol / syr.sizeCc);

    // Summary cards
    const syringeText = syr.label ?? `${syr.sizeCc} cc`;
    const syringeHasIncrementInfo = syringeText.toLowerCase().includes('increment');
    const drawCard: DrawCard = {
      kind: 'stock',
      title: 'Stock to Draw Up',
      volumeMl: drawVol,
      massMg: drawVol * stock,
      volumeText: `${fmt(drawVol, 2)} mL`,
      syringeText,
      tickText: syringeHasIncrementInfo ? undefined : `${syr.incrementMl} mL increment`,
      fills: fills > 1 ? fills : undefined,
    };

    const doseToMgKgHrRow: StepRow = {
      label: 'Dose → mg/kg/hr',
      math: doseToMgKgHrMath(Number(desiredDose), doseUnit),
    };

    const roundingDeltaMl = drawVol - targetVol;
    const hasRoundingChange = Math.abs(roundingDeltaMl) > 1e-9;
    const requestedDurationHr = Number(durationHr);
    const resultCard = buildResultCard(drawVol, stock, rateMlHr, params);

    const stepRows: StepRow[] = [
      doseToMgKgHrRow,
      {
        label: 'Pump rate',
        math: `r = (Dose × W) ÷ S = (${fmt(dosePerKgHr, 4)} × ${fmt(weightKg, 2)}) ÷ ${fmt(stock, 4)} = ${concise(idealRate)} mL/hr → ${resultCard.pumpRateText}`,
      },
      {
        label: 'Volume for duration',
        math: `V = r × T = ${resultCard.pumpRateText} × ${fmt(requestedDurationHr)} hr = ${fmt(targetVol, 3)} mL`,
      },
      {
        label: 'Rounded draw volume',
        math: `round(${fmt(targetVol, 3)} mL → ${fmt(syr.incrementMl, 3)} mL increment) = ${fmt(drawVol, 2)} mL${hasRoundingChange ? ` (Δ ${fmt(roundingDeltaMl, 2)} mL)` : ''}`,
      },
      ...deliverySteps(resultCard, weightKg, doseUnit),
    ];

    return { mode: 'stock', alerts: [], drawCards: [drawCard], resultCard, stepByStep: { rows: stepRows } };
  }

  // ---------- Dilution path ----------
  const limitRate = fluidLimit === undefined ? undefined : fluidLimit * weightKg / 24;
  const minConcentration = limitRate === undefined ? undefined : massPerHour / limitRate;
  const requestedRate = targetConcentrationMgMl !== undefined ? massPerHour / targetConcentrationMgMl : rateTarget ?? limitRate!;
  const constrained = targetConcentrationMgMl !== undefined || limitRate !== undefined;
  const quantities = [requestedRate, requestedRate * Number(durationHr)];
  if (limitRate !== undefined) quantities.push(limitRate, minConcentration!);
  if (!quantities.every(n => Number.isFinite(n) && n > 0)) {
    return { error: 'The entered values exceed the calculation range.' };
  }
  if (minConcentration !== undefined && minConcentration > stock * (1 + 8 * Number.EPSILON)) {
    return { error: `Even undiluted stock requires ${concise(massPerHour / stock)} mL/hr. The fluid limit allows ${concise(limitRate!)} mL/hr for this CRI.` };
  }
  if (targetConcentrationMgMl !== undefined && targetConcentrationMgMl > stock) {
    return { error: `Target concentration exceeds the stock strength of ${concise(stock)} mg/mL.` };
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

  const alerts: VMAlert[] = [];
  if (plan.snappedStockVolumeMl <= 0 || (constrained && plan.optimization.method === 'fallback')) {
    return { error: 'No measurable preparation was found for the entered targets and stock strength.' };
  }
  if (constrained && !plan.feasibleAtDesiredRate && massPerHour / requestedRate > stock * (1 + 8 * Number.EPSILON)) {
    return { error: 'No measurable preparation was found for the entered targets and stock strength.' };
  }
  const pumpRate = rateTarget === undefined ? roundPumpRate(plan.mappingRateMlPerHr, maxPumpSetting) : planningRate;
  if (pumpRate === 0) return zeroPumpRateError;
  const resultCard = buildResultCard(plan.finalTotalVolumeMl, plan.chosenConcentrationMgPerMl, pumpRate, params);
  if (maxPumpSetting !== undefined) {
    const limitDose = convertMgPerKgHr(plan.chosenConcentrationMgPerMl * maxPumpSetting / weightKg, doseUnit);
    alerts.push({ severity: 'info', message: `This CRI contributes ${resultCard.fluidMlKgDayText}. The maximum setting of ${maxPumpSetting.toFixed(2)} mL/hr delivers ${fmt(limitDose, 3)} ${doseUnit}.` });
  }
  for (const msg of plan.warnings) {
    alerts.push({ severity: classifyWarning(msg), message: msg });
  }

  const drawCards: DrawCard[] = [
    {
      kind: 'stock',
      title: 'Stock to Draw Up',
      volumeMl: plan.snappedStockVolumeMl,
      massMg: plan.snappedStockVolumeMl * stock,
      volumeText: `${fmt(plan.snappedStockVolumeMl, 2)} mL`,
      syringeText: plan.stockDraw.syringeLabel ?? `${plan.stockDraw.syringeSizeMl} cc`,
      fills: plan.stockDraw.fills > 1 ? plan.stockDraw.fills : undefined,
    },
  ];
  if (plan.snappedDiluentVolumeMl > 1e-6) {
    drawCards.push({
      kind: 'diluent',
      title: 'Diluent to Draw Up',
      volumeMl: plan.snappedDiluentVolumeMl,
      volumeText: `${fmt(plan.snappedDiluentVolumeMl, 2)} mL`,
      syringeText: plan.diluentDraw.syringeLabel ?? `${plan.diluentDraw.syringeSizeMl} cc`,
      fills: plan.diluentDraw.fills > 1 ? plan.diluentDraw.fills : undefined,
    });
  }

  const targetConcMgPerMl = plan.feasibleAtDesiredRate
    ? plan.neededConcentrationMgPerMl
    : plan.stockConcentrationMgPerMl;
  const snappedStockDelta = plan.snappedStockVolumeMl - plan.rawStockVolumeMl;
  const snappedDilDelta = plan.snappedDiluentVolumeMl - plan.rawDiluentVolumeMl;
  const hasStockDelta = Math.abs(snappedStockDelta) > 1e-9;
  const hasDilDelta = Math.abs(snappedDilDelta) > 1e-9;

  const durationNum = Number(durationHr);
  const stepRows: StepRow[] = [
    {
      label: 'Dose → mg/kg/hr',
      math: doseToMgKgHrMath(Number(desiredDose), doseUnit),
    },
    targetConcentrationMgMl !== undefined ? {
      label: 'Rate at target concentration',
      math: `r = ${concise(massPerHour)} mg/hr ÷ ${concise(targetConcentrationMgMl)} mg/mL = ${concise(planningRate)} mL/hr`,
    } : {
      label: 'Needed concentration',
      math: `C = (Dose × W) ÷ r = (${fmt(dosePerKgHr, 4)} × ${fmt(weightKg, 2)}) ÷ ${fmt(plan.desiredRateMlPerHr, 3)} = ${fmt(plan.neededConcentrationMgPerMl, 4)} mg/mL`,
    },
    {
      label: 'Target concentration',
      math: `C_target = min(C, S) = min(${fmt(plan.neededConcentrationMgPerMl, 4)}, ${fmt(plan.stockConcentrationMgPerMl, 4)}) = ${fmt(targetConcMgPerMl, 4)} mg/mL`,
    },
    {
      label: 'Total volume',
      math: `V_target = r × T = ${fmt(plan.desiredRateMlPerHr, 3)} × ${fmt(durationNum, 2)} = ${fmt(plan.targetTotalVolumeMl, 3)} mL`,
    },
    {
      label: 'Ideal volumes',
      math: `stock = (C_target/S)×V = (${fmt(targetConcMgPerMl, 4)}/${fmt(plan.stockConcentrationMgPerMl, 4)})×${fmt(plan.targetTotalVolumeMl, 3)} = ${fmt(plan.rawStockVolumeMl, 3)} mL; dil = ${fmt(plan.rawDiluentVolumeMl, 3)} mL`,
    },
    {
      label: 'Rounded volumes',
      math: `stock ${fmt(plan.snappedStockVolumeMl, 2)} mL${hasStockDelta ? ` (Δ ${fmt(snappedStockDelta, 2)} mL)` : ''} + dil ${fmt(plan.snappedDiluentVolumeMl, 2)} mL${hasDilDelta ? ` (Δ ${fmt(snappedDilDelta, 2)} mL)` : ''} → C_final ${fmt(plan.chosenConcentrationMgPerMl, 4)} mg/mL (ΔC ${fmt(plan.relConcentrationErrorPct, 2)}%, ΔV ${fmt(plan.relTotalVolumeErrorPct, 2)}%)`,
    },
    {
      label: 'Pump setting',
      math: `${concise(rateTarget ?? plan.mappingRateMlPerHr)} mL/hr → ${resultCard.pumpRateText}`,
    },
    ...deliverySteps(resultCard, weightKg, doseUnit),
  ];

  if (limitRate !== undefined) {
    stepRows.unshift({
      label: 'Fluid limit for this CRI',
      math: `${concise(fluidLimit!)} mL/kg/day × ${concise(weightKg)} kg ÷ 24 = ${concise(limitRate)} mL/hr maximum. Minimum concentration at the prescribed dose = ${concise(minConcentration!)} mg/mL.`,
    });
  }
  if (rateTarget !== undefined && (!plan.feasibleAtDesiredRate || Math.abs(plan.mappingRateMlPerHr - pumpRate) >= 0.005 * pumpRate)) {
    stepRows.push({
      label: 'Calculated rate for prescribed dose',
      math: `r = (Dose × W) ÷ C_final = (${fmt(dosePerKgHr, 4)} × ${fmt(weightKg, 2)}) ÷ ${fmt(plan.chosenConcentrationMgPerMl, 4)} = ${concise(plan.mappingRateMlPerHr)} mL/hr before pump rounding`,
    });
  }

  return { mode: 'dilution', alerts, drawCards, resultCard, stepByStep: { rows: stepRows } };
}
