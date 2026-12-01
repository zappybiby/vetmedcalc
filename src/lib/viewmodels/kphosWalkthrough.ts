import { KCL_K_MEQ_PER_ML, KPHOS_K_MEQ_PER_ML, KPHOS_PHOS_MMOL_PER_ML } from '../definitions/kphos';
import type { KPhosPlan, KPhosPlanInput, KPhosSyringeDraw } from '../helpers/kphos';
import { figure as f, type StepRow } from './criWalkthrough';

function syringeDraw(liquid: string, draw: KPhosSyringeDraw) {
  return { liquid, ideal: draw.rawVolumeMl, actual: draw.volumeMl, syringe: draw.syringeLabel };
}

function targetComparison(label: string, actual: number, target: number, unit: string) {
  const delivered = f(actual);
  const ordered = f(target);
  return `${label} ${delivered} ${unit}${delivered === ordered ? '' : ` (target ${ordered} ${unit})`}.`;
}

export function kphosPumpRate(plan: KPhosPlan) {
  const rate = plan.criPumpRateMlHr;
  const entered = plan.criRequestedRateFeasible === true;
  return {
    label: entered ? 'Pump setting' : 'Calculated pump rate',
    value: rate === null ? '—' : entered ? String(rate) : f(rate),
  };
}

export function kphosPreparationIssue(plan: KPhosPlan): string | undefined {
  if (plan.criTotalVolumeMl !== 0 || (plan.criPumpRateMlHr ?? 0) <= 0) return;
  return (plan.kPhosRawStockMl ?? 0) > 0
    ? 'The KPhos draw rounds to 0 mL on the selected syringe.'
    : 'The entered rate requires 0 mL of KPhos. There is no CRI to prepare.';
}

function phosphateSteps(input: KPhosPlanInput, plan: KPhosPlan): StepRow[] {
  const { phosTargetMmolKgHr: target, weightKg: kg, mainFluidRateMlHr: mainRate } = input;
  if (!plan.hasPhosTarget || target === null || kg === null || mainRate === null || kg <= 0) return [];

  const totalTarget = input.phosTargetBasis !== 'added';
  const targetPerHour = target * kg;
  const nativePerHour = input.mainFluid.nativePhosMmolPerL * mainRate / 1000;
  const remaining = Math.max(0, target - (totalTarget ? (plan.mainNativePhosDeliveryMmolKgHr ?? 0) : 0)) * kg;
  const lines = [`${f(target)} mmol/kg/hr × ${f(kg)} kg ≈ ${f(targetPerHour)} mmol/hr requested`];
  if (totalTarget) {
    lines.push(`${input.mainFluid.label} · ${f(input.mainFluid.nativePhosMmolPerL)} mmol/L × ${f(mainRate / 1000)} L/hr ≈ ${f(nativePerHour)} mmol/hr`,
      `Remaining · max(0, ${f(targetPerHour)} − ${f(nativePerHour)}) ≈ ${f(remaining)} mmol/hr`);
  }
  const rows: StepRow[] = [{
    label: 'Phosphate requirement',
    why: totalTarget ? undefined : 'Only phosphate from KPhos counts toward the added target.',
    math: lines.join('\n'),
    note: remaining === 0
      ? (input.mode === 'cri' ? 'No KPhos CRI is needed.' : 'No KPhos is needed in the bag.')
      : undefined,
  }];
  if (remaining === 0 || plan.kPhosRawStockMl === null) return rows;

  const stockStrength = KPHOS_PHOS_MMOL_PER_ML;
  const stockDraws = plan.kPhosDraw ? [syringeDraw('Potassium phosphate (KPhos)', plan.kPhosDraw)] : [];
  if (input.mode === 'bag' && input.mainBagVolumeMl !== null && plan.mainBagRuntimeHr !== null) {
    const hours = plan.mainBagRuntimeHr;
    rows.push({
      label: 'KPhos in the main bag',
      math: `Bag runtime · ${f(input.mainBagVolumeMl)} mL ÷ ${f(mainRate)} mL/hr ≈ ${f(hours)} hr\n` +
        `${f(remaining)} mmol/hr × ${f(hours)} hr ÷ ${f(stockStrength)} mmol/mL ≈ ${f(plan.kPhosRawStockMl)} mL of KPhos`,
      draws: stockDraws,
      note: plan.kPhosStockMl === 0 ? 'This draw rounds to 0 mL. The bag receives no added phosphate.' : undefined,
    });
    return rows;
  }

  const hours = input.criDurationHr;
  const pump = plan.criPumpRateMlHr;
  if (hours === null || hours <= 0 || pump === null || plan.criTotalVolumeMl === null || plan.criRawDiluentVolumeMl === null) return rows;
  const stockRate = plan.kPhosRawStockMl / hours;
  const diluentRate = plan.criRawDiluentVolumeMl / hours;
  const diluentStrength = totalTarget ? input.criDiluentFluid.nativePhosMmolPerL / 1000 : 0;
  const requested = input.criRateMlHr;
  const rateLines: string[] = [];
  if (requested !== null && plan.criRequestedRateFeasible && diluentStrength > 0) {
    rateLines.push(`KPhos · (${f(remaining)} mmol/hr − ${f(diluentStrength)} mmol/mL × ${f(requested)} mL/hr) ÷ (${f(stockStrength)} mmol/mL − ${f(diluentStrength)} mmol/mL) ≈ ${f(stockRate)} mL/hr`);
  } else {
    rateLines.push(`KPhos · ${f(remaining)} mmol/hr ÷ ${f(stockStrength)} mmol/mL ≈ ${f(stockRate)} mL/hr`);
  }
  if (requested !== null && plan.criRequestedRateFeasible) {
    rateLines.push(`Diluent · ${f(requested)} − ${f(stockRate)} ≈ ${f(diluentRate)} mL/hr`);
  }
  const pumpDisplay = kphosPumpRate(plan);
  rateLines.push(`${pumpDisplay.label} · ${pumpDisplay.value} mL/hr`);
  let rateNote;
  if (requested !== null && plan.criRateIssue === 'below-stock-rate') {
    rateNote = `Undiluted KPhos requires ${f(pump)} mL/hr, above the requested ${f(requested)} mL/hr.`;
  } else if (requested !== null && plan.criRateIssue === 'diluent-exceeds-phos-target') {
    rateNote = `At ${f(requested)} mL/hr, the diluent alone supplies ${f(diluentStrength * requested)} mmol/hr. Only ${f(remaining)} mmol/hr is needed, so this CRI uses undiluted KPhos at ${f(pump)} mL/hr.`;
  } else if (requested === null) {
    rateNote = 'Dose and runtime use the calculated rate for undiluted KPhos.';
  }
  rows.push({
    label: 'KPhos CRI pump rate',
    why: requested !== null && plan.criRequestedRateFeasible && diluentStrength > 0
      ? `Each mL of KPhos replaces 1 mL of ${input.criDiluentFluid.label}, which also supplies phosphate.`
      : undefined,
    math: rateLines.join('\n'), note: rateNote,
  });

  const drawLines = [`KPhos · ${f(stockRate)} mL/hr × ${f(hours)} hr ≈ ${f(plan.kPhosRawStockMl)} mL`];
  if (plan.criRawDiluentVolumeMl > 0 && plan.criDiluentDraw) {
    stockDraws.push(syringeDraw(input.criDiluentFluid.label, plan.criDiluentDraw));
    drawLines.push(`Diluent · ${f(diluentRate)} mL/hr × ${f(hours)} hr ≈ ${f(plan.criRawDiluentVolumeMl)} mL`);
  }
  if (pump > 0 && plan.criTotalVolumeMl > 0 && plan.criActualRuntimeHr !== null && plan.kPhosStockMl !== null && plan.criDiluentVolumeMl !== null) {
    if (plan.criDiluentVolumeMl > 0) {
      drawLines.push(`Prepared volume · ${f(plan.kPhosStockMl)} mL of stock drug + ${f(plan.criDiluentVolumeMl)} mL of diluent ≈ ${f(plan.criTotalVolumeMl)} mL`);
    }
    drawLines.push(`Runtime · ${f(plan.criTotalVolumeMl)} mL ÷ ${f(pump)} mL/hr ≈ ${f(plan.criActualRuntimeHr)} hr`);
  }
  rows.push({
    label: 'Prepare the CRI',
    why: plan.criRawDiluentVolumeMl > 0
      ? 'The calculator rounds both draws together to keep the phosphate concentration and volume close to target.'
      : undefined,
    math: drawLines.join('\n'), draws: stockDraws,
  });
  return rows;
}

function potassiumSteps(input: KPhosPlanInput, plan: KPhosPlan): StepRow[] {
  const bagMl = input.mainBagVolumeMl;
  const target = input.kTargetMeqPerL;
  if (!plan.hasKTarget || target === null || bagMl === null || bagMl <= 0 || plan.kClRequiredMeqPerL === null || plan.kClAddedMeqPerL === null || !plan.kClDraw) return [];
  const bagLiters = bagMl / 1000;
  const totalTarget = input.kTargetBasis === 'total';
  const math: string[] = [];
  const credits: string[] = [];
  if (plan.hasPhosTarget && plan.kPhosKCreditMeqPerL !== null) {
    if (input.mode === 'bag' && plan.kPhosStockMl !== null) {
      math.push(`KPhos · ${f(plan.kPhosStockMl)} mL × ${f(KPHOS_K_MEQ_PER_ML)} mEq/mL ÷ ${f(bagLiters)} L ≈ ${f(plan.kPhosKCreditMeqPerL)} mEq/L`);
    } else if (input.mainFluidRateMlHr && plan.kPhosStockRateMlHr !== null) {
      if (plan.criTotalVolumeMl && plan.criPumpRateMlHr !== null && plan.kPhosStockMl !== null) {
        math.push(`Stock drug rate · ${f(plan.criPumpRateMlHr)} mL/hr × (${f(plan.kPhosStockMl)} mL ÷ ${f(plan.criTotalVolumeMl)} mL) ≈ ${f(plan.kPhosStockRateMlHr)} mL/hr`);
      }
      math.push(`KPhos · ${f(plan.kPhosStockRateMlHr)} mL/hr × ${f(KPHOS_K_MEQ_PER_ML)} mEq/mL ÷ ${f(input.mainFluidRateMlHr / 1000)} L/hr ≈ ${f(plan.kPhosKCreditMeqPerL)} mEq/L equivalent`);
    }
    credits.push(`${f(plan.kPhosKCreditMeqPerL)} (KPhos)`);
  }
  if (totalTarget) {
    credits.push(`${f(input.mainFluid.nativeKMeqPerL)} (main fluid)`);
    if (input.mode === 'cri' && plan.criDiluentRateMlHr && input.mainFluidRateMlHr && plan.criDiluentKEquivalentMeqPerL !== null) {
      math.push(`Diluent · ${f(input.criDiluentFluid.nativeKMeqPerL)} mEq/L × ${f(plan.criDiluentRateMlHr)} mL/hr ÷ ${f(input.mainFluidRateMlHr)} mL/hr ≈ ${f(plan.criDiluentKEquivalentMeqPerL)} mEq/L equivalent`);
      credits.push(`${f(plan.criDiluentKEquivalentMeqPerL)} (diluent)`);
    }
  }
  const remaining = plan.kClRequiredMeqPerL;
  math.push(credits.length ? `Needed from KCl · max(0, ${f(target)} − ${credits.join(' − ')}) ≈ ${f(remaining)} mEq/L`
    : `Needed from KCl · ${f(target)} mEq/L added`);
  const rows: StepRow[] = [{
    label: 'Potassium target',
    why: input.mode === 'cri' && plan.hasPhosTarget
      ? 'Potassium from the separate CRI is expressed per liter of main fluid for comparison with the target.' : undefined,
    math: math.join('\n'),
    note: remaining === 0 ? 'The potassium target is already met. No KCl is needed.' : undefined,
  }];
  if (remaining === 0) return rows;
  const draw = plan.kClDraw;
  rows.push({
    label: 'KCl in the main bag',
    math: `${f(remaining)} mEq/L × ${f(bagLiters)} L ÷ ${f(KCL_K_MEQ_PER_ML)} mEq/mL ≈ ${f(draw.rawVolumeMl)} mL of KCl`,
    draws: [syringeDraw('Potassium chloride (KCl)', draw)],
  });
  return rows;
}

function deliverySteps(input: KPhosPlanInput, plan: KPhosPlan): StepRow[] {
  const bagK = plan.finalMainBagKMeqPerL;
  const bagPhos = plan.finalMainBagPhosMmolPerL;
  if (bagK === null || bagPhos === null) return [];
  const bagLiters = (input.mainBagVolumeMl ?? 0) / 1000;
  const phosInBag = input.mode === 'bag' && plan.hasPhosTarget;
  const stockMl = plan.kPhosStockMl ?? 0;
  const rows: StepRow[] = [];
  const { weightKg: kg, mainFluidRateMlHr: mainRate } = input;
  if (bagLiters > 0 && (phosInBag || plan.hasKTarget)) {
    const kAmounts: string[] = [];
    if (phosInBag) kAmounts.push(`${f(stockMl)} mL × ${f(KPHOS_K_MEQ_PER_ML)} mEq/mL`);
    if (plan.hasKTarget && plan.kClStockMl !== null) kAmounts.push(`${f(plan.kClStockMl)} mL × ${f(KCL_K_MEQ_PER_ML)} mEq/mL`);
    const phosAdded = phosInBag ? ` + ${f(stockMl)} mL × ${f(KPHOS_PHOS_MMOL_PER_ML)} mmol/mL ÷ ${f(bagLiters)} L` : '';
    rows.push({
      label: 'Main bag concentration',
      why: 'These concentrations use the syringe draws and the labeled bag volume.',
      math: `Potassium · ${f(input.mainFluid.nativeKMeqPerL)} mEq/L + (${kAmounts.join(' + ')}) ÷ ${f(bagLiters)} L ≈ ${f(bagK)} mEq/L\n` +
        (phosAdded ? `Phosphate · ${f(input.mainFluid.nativePhosMmolPerL)} mmol/L${phosAdded} ≈ ${f(bagPhos)} mmol/L` : `Phosphate · ${f(bagPhos)} mmol/L from the main fluid`),
      note: !kg || !mainRate || kg <= 0 || mainRate <= 0 ? 'Enter weight and main fluid rate to see the dose per kg.' : undefined,
    });
  }
  if (kg === null || kg <= 0 || mainRate === null || mainRate <= 0 || plan.totalPhosDeliveryMmolKgHr === null || plan.totalKDeliveryMeqKgHr === null) return rows;

  const litersPerHour = mainRate / 1000;
  const math: string[] = [];
  for (const [name, unit, bagConcentration, stockStrength, diluentStrength, totalDose] of [
    ['Phosphate', 'mmol', bagPhos, KPHOS_PHOS_MMOL_PER_ML, input.criDiluentFluid.nativePhosMmolPerL, plan.totalPhosDeliveryMmolKgHr],
    ['Potassium', 'mEq', bagK, KPHOS_K_MEQ_PER_ML, input.criDiluentFluid.nativeKMeqPerL, plan.totalKDeliveryMeqKgHr],
  ] as const) {
    const fromBag = bagConcentration * litersPerHour / kg;
    const doseUnit = `${unit}/kg/hr`;
    if (math.length) math.push('');
    math.push(`${name} from main fluid · ${f(bagConcentration)} ${unit}/L × ${f(litersPerHour)} L/hr ÷ ${f(kg)} kg ≈ ${f(fromBag)} ${doseUnit}`);
    if (input.mode === 'cri' && plan.hasPhosTarget && plan.criTotalVolumeMl && plan.criPumpRateMlHr !== null) {
      const diluentMl = plan.criDiluentVolumeMl ?? 0;
      const criConcentration = (stockMl * stockStrength + diluentMl * diluentStrength / 1000) / plan.criTotalVolumeMl;
      const fromCri = criConcentration * plan.criPumpRateMlHr / kg;
      if (diluentMl > 0) {
        math.push(`CRI ${name.toLowerCase()} concentration · (${f(stockMl)} mL × ${f(stockStrength)} ${unit}/mL + ${f(diluentMl / 1000)} L × ${f(diluentStrength)} ${unit}/L) ÷ ${f(plan.criTotalVolumeMl)} mL ≈ ${f(criConcentration)} ${unit}/mL`);
      }
      math.push(`${name} from CRI · ${f(criConcentration)} ${unit}/mL × ${f(plan.criPumpRateMlHr)} mL/hr ÷ ${f(kg)} kg ≈ ${f(fromCri)} ${doseUnit}`,
        `Total ${name.toLowerCase()} · ${f(fromBag)} + ${f(fromCri)} ≈ ${f(totalDose)} ${doseUnit}`);
    }
  }
  const comparisons: string[] = [];
  if (input.phosTargetMmolKgHr !== null && plan.selectedPhosDeliveryMmolKgHr !== null) {
    const label = input.phosTargetBasis === 'added' ? 'Added phosphate' : 'Total phosphate';
    comparisons.push(targetComparison(label, plan.selectedPhosDeliveryMmolKgHr, input.phosTargetMmolKgHr, 'mmol/kg/hr'));
  }
  if (input.kTargetMeqPerL !== null && plan.selectedKActualMeqPerL !== null) {
    const label = input.kTargetBasis === 'added' ? 'Added potassium' : 'Total potassium';
    comparisons.push(targetComparison(label, plan.selectedKActualMeqPerL, input.kTargetMeqPerL, 'mEq/L'));
  }
  rows.push({
    label: 'Total delivery',
    math: math.join('\n'), note: comparisons.join(' '),
  });
  return rows;
}

export function kphosSteps(input: KPhosPlanInput, plan: KPhosPlan): StepRow[] {
  if (!plan.hasPhosTarget && !plan.hasKTarget) return [];
  if (plan.finalMainBagKMeqPerL === null || plan.finalMainBagPhosMmolPerL === null || kphosPreparationIssue(plan)) return [];
  return [...phosphateSteps(input, plan), ...potassiumSteps(input, plan), ...deliverySteps(input, plan)];
}
