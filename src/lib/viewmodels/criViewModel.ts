import type { Patient } from '../stores/patient';
import type { MedicationDef, SyringeDef } from '../definitions/types';
import { SYRINGES } from '../definitions';
import { computeMixturePlan, type DoseUnit } from '../helpers/doseMapping';

export type VMAlert = { severity: 'warn' | 'info'; message: string };

export type DrawCard = {
  kind: 'stock' | 'diluent';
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

function fmt(x: number | null | undefined, digits = 2) {
  if (x == null || Number.isNaN(x)) return '—';
  return Number(x).toFixed(digits);
}

function unitConstant(u: DoseUnit) {
  switch (u) {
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
      return 1;
  }
}

function concMgPerMl(m?: MedicationDef | null) {
  if (!m) return null;
  return m.concentration.units === 'mg/mL'
    ? m.concentration.value
    : m.concentration.value / 1000;
}

function chooseSyringeForVolume(volMl: number, syrs: readonly SyringeDef[]): SyringeDef {
  const sorted = [...syrs].sort((a, b) => a.sizeCc - b.sizeCc || a.incrementMl - b.incrementMl);
  const oneFill = sorted.filter((s) => s.sizeCc >= volMl);
  if (oneFill.length) {
    return oneFill.sort((a, b) => a.incrementMl - b.incrementMl || a.sizeCc - b.sizeCc)[0];
  }
  return sorted[sorted.length - 1];
}

function roundToInc(v: number, inc: number) {
  return Math.round(v / inc) * inc;
}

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

function formatDose(valueMgPerKgHr: number, unit: DoseUnit): string {
  return `${fmt(convertMgPerKgHr(valueMgPerKgHr, unit), 3)} ${unit}`;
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
  // ---------- Stock-only path ----------
  if (rateTarget === undefined && targetConcentrationMgMl === undefined && fluidLimit === undefined) {
    const stockConcMgPerMl = concMgPerMl(med) as number;
    const rateMlHr = (dosePerKgHr * weightKg) / stockConcMgPerMl;
    const targetVol = rateMlHr * Number(durationHr);
    const syr = chooseSyringeForVolume(targetVol, SYRINGES);
    const drawVol = roundToInc(targetVol, syr.incrementMl);
    const fills = Math.ceil(drawVol / syr.sizeCc);

    const massRateMgHr = rateMlHr * stockConcMgPerMl;
    const actualDoseMgPerKgHr = massRateMgHr / weightKg;

    // Alerts: none special in stock-only right now (could add fill guidance)
    const alerts: VMAlert[] = [];

    // Summary cards
    const syringeText = syr.label ?? `${syr.sizeCc} cc`;
    const syringeHasIncrementInfo = syringeText.toLowerCase().includes('increment');
    const drawCard: DrawCard = {
      kind: 'stock',
      title: 'Stock to Draw Up',
      volumeMl: drawVol,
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
    const actualRuntimeHr = rateMlHr > 0 ? (drawVol / rateMlHr) : requestedDurationHr;
    const runtimeDeltaHr = actualRuntimeHr - requestedDurationHr;

    const stepRows: StepRow[] = [
      doseToMgKgHrRow,
      {
        label: 'Pump rate',
        math: `r = (Dose × W) ÷ S = (${fmt(dosePerKgHr, 4)} × ${fmt(weightKg, 2)}) ÷ ${fmt(stockConcMgPerMl, 4)} = ${fmt(rateMlHr, 3)} mL/hr`,
      },
      {
        label: 'Volume for duration',
        math: `V = r × T = ${fmt(rateMlHr, 3)} × ${fmt(requestedDurationHr, 2)} = ${fmt(targetVol, 3)} mL`,
      },
      {
        label: 'Rounded draw volume',
        math: `round(${fmt(targetVol, 3)} mL → ${fmt(syr.incrementMl, 3)} mL increment) = ${fmt(drawVol, 2)} mL${hasRoundingChange ? ` (Δ ${fmt(roundingDeltaMl, 2)} mL)` : ''}`,
      },
    ];

    if (hasRoundingChange && rateMlHr > 0) {
      stepRows.push({
        label: 'Actual runtime',
        math: `T = V ÷ r = ${fmt(drawVol, 2)} ÷ ${fmt(rateMlHr, 3)} = ${fmt(actualRuntimeHr, 2)} hr (Δ ${fmt(runtimeDeltaHr, 2)} hr)`,
      });
    }

    const resultCard: ResultCard = {
      title: 'Result',
      totalVolumeMl: drawVol,
      totalVolumeText: `${fmt(drawVol, 2)} mL`,
      finalConcentrationMgPerMl: stockConcMgPerMl,
      finalConcentrationText: `${fmt(stockConcMgPerMl, 4)} mg/mL`,
      pumpRateMlPerHr: rateMlHr,
      pumpRateText: `${fmt(rateMlHr, 2)} mL/hr`,
      deliveredDoseText: formatDose(actualDoseMgPerKgHr, doseUnit),
      runtimeText: `${fmt(actualRuntimeHr, 2)} hr`,
      runtimeNoteText: Math.abs(runtimeDeltaHr) >= 0.05 ? `target ${fmt(requestedDurationHr, 2)} hr · ${runtimeDeltaHr >= 0 ? '+' : ''}${fmt(runtimeDeltaHr, 2)} hr` : undefined,
    };

    return { mode: 'stock', alerts, drawCards: [drawCard], resultCard, stepByStep: { rows: stepRows } };
  }

  // ---------- Dilution path ----------
  const massPerHour = dosePerKgHr * weightKg;
  const stock = concMgPerMl(med)!;
  const limitRate = fluidLimit === undefined ? undefined : fluidLimit * weightKg / 24;
  const minConcentration = limitRate === undefined ? undefined : massPerHour / limitRate;
  const planningRate = targetConcentrationMgMl !== undefined ? massPerHour / targetConcentrationMgMl : rateTarget ?? limitRate!;
  const constrained = targetConcentrationMgMl !== undefined || limitRate !== undefined;
  const quantities = [stock, massPerHour, planningRate, planningRate * Number(durationHr)];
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
  if (limitRate !== undefined && planningRate > limitRate * (1 + 8 * Number.EPSILON)) {
    return { error: `The target requires ${concise(planningRate)} mL/hr. The fluid limit allows ${concise(limitRate)} mL/hr and requires at least ${concise(minConcentration!)} mg/mL at this dose.` };
  }
  const plan = computeMixturePlan({
    weightKg,
    medication: med!,
    desiredDose: Number(desiredDose),
    doseUnit,
    desiredRateMlPerHr: planningRate,
    minConcentrationMgPerMl: minConcentration,
    desiredDurationHr: Number(durationHr),
    syringes: SYRINGES,
  });

  const alerts: VMAlert[] = [];
  if (constrained && (!plan.feasibleAtDesiredRate || plan.optimization.method === 'fallback')) {
    return { error: 'No measurable preparation was found for the entered targets and stock strength.' };
  }
  let pumpRate = planningRate;
  if (rateTarget === undefined) {
    pumpRate = Number(plan.mappingRateMlPerHr.toPrecision(6));
    if (limitRate !== undefined && pumpRate > limitRate) {
      const scale = 10 ** (5 - Math.floor(Math.log10(limitRate)));
      pumpRate = Math.floor(limitRate * scale) / scale;
    }
  }
  if (limitRate !== undefined) {
    if (pumpRate > limitRate || !(pumpRate > 0)) return { error: 'The pump rate exceeds the fluid limit.' };
    const limitDose = convertMgPerKgHr(plan.chosenConcentrationMgPerMl * limitRate / weightKg, doseUnit);
    alerts.push({ severity: 'info', message: `This CRI contributes ${concise(pumpRate * 24 / weightKg)} mL/kg/day. With this mix, the fluid limit of ${concise(fluidLimit!)} mL/kg/day is reached at ${concise(limitDose)} ${doseUnit}.` });
  }
  if (!plan.feasibleAtDesiredRate) {
    alerts.push({
      severity: 'warn',
      message: `At ${fmt(plan.desiredRateMlPerHr, 2)} mL/hr stock is too weak to match the dose. Use ${fmt(plan.mappingRateMlPerHr, 3)} mL/hr to hit the target.`,
    });
  }
  for (const msg of plan.warnings) {
    const low = msg.toLowerCase();
    if (!plan.feasibleAtDesiredRate && low.startsWith('stock too weak')) continue;
    alerts.push({ severity: classifyWarning(msg), message: msg });
  }

  const drawCards: DrawCard[] = [
    {
      kind: 'stock',
      title: 'Stock to Draw Up',
      volumeMl: plan.snappedStockVolumeMl,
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

  const mgPerHr = plan.chosenConcentrationMgPerMl * pumpRate;
  const actualDoseMgPerKgHr = mgPerHr / weightKg;
  const targetConcMgPerMl = plan.feasibleAtDesiredRate
    ? plan.neededConcentrationMgPerMl
    : plan.stockConcentrationMgPerMl;
  const targetRuntimeHr = plan.finalTotalVolumeMl / pumpRate;

  const deliveredDoseLine = constrained
    ? `${concise(convertMgPerKgHr(actualDoseMgPerKgHr, doseUnit))} ${doseUnit}`
    : formatDose(actualDoseMgPerKgHr, doseUnit);
  const deliveredDoseMgKgHrLine = formatDose(actualDoseMgPerKgHr, 'mg/kg/hr');
  const deliveredDoseSuffix = doseUnit === 'mg/kg/hr' ? '' : ` (= ${deliveredDoseLine})`;
  const snappedStockDelta = plan.snappedStockVolumeMl - plan.rawStockVolumeMl;
  const snappedDilDelta = plan.snappedDiluentVolumeMl - plan.rawDiluentVolumeMl;
  const hasStockDelta = Math.abs(snappedStockDelta) > 1e-9;
  const hasDilDelta = Math.abs(snappedDilDelta) > 1e-9;

  const resultCard: ResultCard = {
    title: 'Result',
    totalVolumeMl: plan.finalTotalVolumeMl,
    totalVolumeText: `${fmt(plan.finalTotalVolumeMl, 2)} mL`,
    finalConcentrationMgPerMl: plan.chosenConcentrationMgPerMl,
    finalConcentrationText: params.concentrationUnit === 'mcg'
      ? `${concise(plan.chosenConcentrationMgPerMl * 1000)} mcg/mL`
      : `${constrained ? concise(plan.chosenConcentrationMgPerMl) : fmt(plan.chosenConcentrationMgPerMl, 4)} mg/mL`,
    pumpRateMlPerHr: pumpRate,
    pumpRateText: `${constrained ? pumpRate : fmt(pumpRate, 2)} mL/hr`,
    deliveredDoseText: deliveredDoseLine,
    runtimeText: `${fmt(targetRuntimeHr, 2)} hr`,
    runtimeNoteText: Math.abs(targetRuntimeHr - Number(durationHr)) >= 0.05 ? `target ${fmt(Number(durationHr), 2)} hr · ${targetRuntimeHr >= Number(durationHr) ? '+' : ''}${fmt(targetRuntimeHr - Number(durationHr), 2)} hr` : undefined,
  };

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
      label: 'Delivered dose',
      math: `Dose = (C_final × r) ÷ W = (${concise(plan.chosenConcentrationMgPerMl)} × ${concise(pumpRate)}) ÷ ${fmt(weightKg, 2)} = ${deliveredDoseMgKgHrLine}${deliveredDoseSuffix}`,
    },
  ];

  const mappingRateDeltaPct = Math.abs(plan.mappingRateMlPerHr - plan.desiredRateMlPerHr) / Math.max(1e-9, plan.desiredRateMlPerHr) * 100;
  if (limitRate !== undefined) {
    stepRows.unshift({
      label: 'Fluid limit for this CRI',
      math: `${concise(fluidLimit!)} mL/kg/day × ${concise(weightKg)} kg ÷ 24 = ${concise(limitRate)} mL/hr maximum. Minimum concentration at the prescribed dose = ${concise(minConcentration!)} mg/mL.`,
    });
  }
  if (plan.desiredRateMlPerHr > 0 && (mappingRateDeltaPct >= 0.5 || !plan.feasibleAtDesiredRate)) {
    stepRows.push({
      label: 'Rate to hit target dose',
      math: `r = (Dose × W) ÷ C_final = (${fmt(dosePerKgHr, 4)} × ${fmt(weightKg, 2)}) ÷ ${fmt(plan.chosenConcentrationMgPerMl, 4)} = ${fmt(plan.mappingRateMlPerHr, 3)} mL/hr`,
    });
  }

  if (plan.desiredRateMlPerHr > 0 && Math.abs(targetRuntimeHr - durationNum) >= 0.05) {
    stepRows.push({
      label: 'Actual runtime',
      math: `T = V_final ÷ r = ${fmt(plan.finalTotalVolumeMl, 2)} ÷ ${concise(pumpRate)} = ${fmt(targetRuntimeHr, 2)} hr (Δ ${fmt(targetRuntimeHr - durationNum, 2)} hr)`,
    });
  }

  return { mode: 'dilution', alerts, drawCards, resultCard, stepByStep: { rows: stepRows } };
}
