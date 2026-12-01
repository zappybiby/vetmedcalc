import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null } });
after(() => server.close());
const { optimizeDrugBag } = await server.ssrLoadModule('/src/lib/helpers/drugInBag.ts');
const { bagSteps } = await server.ssrLoadModule('/src/lib/viewmodels/criWalkthrough.ts');
const { calculateKPhosPlan } = await server.ssrLoadModule('/src/lib/helpers/kphos.ts');
const { getKPhosBaseFluid } = await server.ssrLoadModule('/src/lib/definitions/kphos.ts');
const { kphosPreparationIssue, kphosSteps } = await server.ssrLoadModule('/src/lib/viewmodels/kphosWalkthrough.ts');

for (const [mode, increment, expectedRate] of [
  ['rate', 1, 20], ['rate', 0.1, 20.5], ['duration', 1, 20], ['duration', 0.1, 20.2],
]) {
  test(`multi-drug ${mode} with ${increment} mL/hr precision traces the measured draws and the shared setting`, () => {
    const perKg = [0.021, 0.012];
    const { plan } = optimizeDrugBag({
      weightKg: 10, bagMl: 250, increment,
      drugs: perKg.map(doseMgKgHr => ({ doseMgKgHr, concentrationMgMl: 1 })),
      ...(mode === 'duration' ? { mode, durationHr: 12 } : { mode, rateMlHr: 20.46 }),
    });
    const steps = bagSteps(plan, {
      volume: 250, weight: 10, increment,
      ...(mode === 'duration' ? { duration: 12 } : { targetRate: 20.46 }),
    }, [
      { name: 'First drug', dose: 0.021, unit: 'mg/kg/hr', stock: 1, deliveredText: plan.drugs[0].deliveredMgKgHr + ' mg/kg/hr' },
      { name: 'Second drug', dose: 0.2, unit: 'mcg/kg/min', stock: 1, deliveredText: (plan.drugs[1].deliveredMgKgHr / 0.06).toFixed(4) + ' mcg/kg/min' },
    ]);
    const math = steps.map(step => step.math).join('\n');
    assert.ok(math.includes(`250 mL ÷ ${expectedRate} mL/hr`));
    assert.match(math, /0\.2 mcg\/kg\/min.*0\.12 mg\/hr/);
    assert.deepEqual(steps.flatMap(step => step.draws ?? []).map(draw => draw.actual), [2.6, 1.5]);
    assert.match(math, /2\.6 mL \+ 1\.5 mL = 4\.1 mL total\nRemove 5 mL from the bag/);
    assert.match(math, /250 mL − 5 mL \+ 4\.1 mL ≈ 249\.1 mL/);
    assert.doesNotMatch(JSON.stringify(steps), /\bstock\b(?! drug)|\bundefined\b/i);
  });
}

test('a bag order below the first pump or syringe mark rounds up only when the nearest setting is positive', () => {
  const solve = (rateMlHr, doseMgKgHr) => optimizeDrugBag({
    mode: 'rate', weightKg: 1, bagMl: 10, rateMlHr, increment: 0.1,
    drugs: [{ name: 'Example', concentrationMgMl: 1, doseMgKgHr }],
  });
  assert.match(solve(0.049, 0.00005).error, /rate rounds to 0 mL\/hr/);
  assert.match(solve(0.05, 0.000049).error, /Example: the stock drug draw rounds to 0 mL/);
  const { plan } = solve(0.05, 0.00005);
  assert.equal(plan.rate, 0.1);
  assert.equal(plan.drugs[0].draw, 0.01);
  assert.equal(plan.drugs[0].belowFirstMark, true);
  assert.equal(plan.drugs[0].deliveredMgKgHr, 0.0001);
});

test('whole-mL bag withdrawal uses the total of measured draws and must fit the entered bag', () => {
  const solve = (bagMl, draws) => optimizeDrugBag({
    mode: 'rate', weightKg: 1, bagMl, rateMlHr: 1, increment: 1,
    drugs: draws.map(draw => ({ concentrationMgMl: 1, doseMgKgHr: draw / bagMl })),
  });
  const { plan } = solve(100, [0.58, 0.29, 0.13]);
  assert.equal(plan.totalDraw, 1);
  assert.equal(plan.removalMl, 1);
  assert.equal(solve(100, [20, 0.6]).plan.removalMl, 21);
  assert.equal(solve(100, [61]).plan.drugs[0].fills, 2);
  assert.match(solve(0.5, [0.1]).error, /withdrawal exceeds/);
  assert.match(solve(1, [0.1]).error, /no base fluid/);
  assert.equal(solve(1, [1]).plan.totalDraw, 1);
});

const fluid = getKPhosBaseFluid('isolyte-s');
const electrolytes = {
  mode: 'bag', weightKg: 10, mainBagVolumeMl: 500, mainFluidRateMlHr: 20,
  mainFluid: fluid, criDiluentFluid: fluid, phosTargetMmolKgHr: 0.01, kTargetMeqPerL: 30,
  phosTargetBasis: 'total', kTargetBasis: 'total', criDurationHr: 12, criRateMlHr: 2,
};
function trace(overrides) {
  const input = { ...electrolytes, ...overrides };
  const rows = kphosSteps(input, calculateKPhosPlan(input));
  assert.doesNotMatch(JSON.stringify(rows), /NaN|Infinity|undefined/);
  return rows;
}
const drawVolumes = rows => rows.flatMap(row => row.draws ?? []).map(draw => Number(draw.actual.toFixed(6)));

test('main bag accounts for native phosphate and the potassium in the rounded KPhos draw', () => {
  const rows = trace({});
  assert.deepEqual(drawVolumes(rows), [0.75, 4.6]);
  const potassium = rows.find(row => row.label === 'Potassium target');
  assert.match(potassium.math, /6\.6/);
  assert.match(potassium.math, /18\.4 mEq\/L/);
  const delivery = rows.find(row => row.label === 'Total delivery');
  assert.match(delivery.math, /0\.01 mmol\/kg\/hr/);
  assert.match(delivery.math, /0\.06 mEq\/kg\/hr/);
});

test('separate CRI changes the draw and runtime with the selected electrolyte basis', () => {
  const total = trace({ mode: 'cri' });
  const added = trace({ mode: 'cri', phosTargetBasis: 'added', kTargetBasis: 'added' });
  assert.deepEqual(drawVolumes(total), [0.36, 24, 4.6]);
  assert.deepEqual(drawVolumes(added), [0.39, 23, 5.6]);
  assert.ok(total.some(row => row.math.includes('12.18 hr')));
  assert.ok(added.some(row => row.math.includes('11.695 hr')));
  for (const rows of [total, added]) {
    assert.match(rows.find(row => row.label === 'KPhos CRI pump rate').math, /Pump setting · 2 mL\/hr$/);
  }
});

test('infeasible CRI rates explain why the plan uses undiluted KPhos', () => {
  for (const [criRateMlHr, reason] of [[0.01, /above the requested 0\.01 mL\/hr/], [250, /diluent alone supplies/]]) {
    const rows = trace({ mode: 'cri', criRateMlHr });
    const pump = rows.find(row => row.label === 'KPhos CRI pump rate');
    assert.match(pump.note, reason);
    assert.ok(pump.note.includes('0.03 mL/hr'));
    assert.deepEqual(drawVolumes(rows), [0.36, 4.6]);
  }
});

test('a blank KPhos pump rate identifies the calculated rate used for delivery', () => {
  const rows = trace({ mode: 'cri', criRateMlHr: null, mainFluid: getKPhosBaseFluid('normal-saline') });
  const pump = rows.find(row => row.label === 'KPhos CRI pump rate');
  assert.match(pump.math, /Calculated pump rate · 0\.0333333 mL\/hr$/);
  assert.match(pump.note, /Dose and runtime use the calculated rate/);
  assert.match(rows.find(row => row.label === 'Total delivery').math, /0\.0333333 mL\/hr/);
});

test('KCl alone can report bag concentration without inventing delivery for a missing weight or rate', () => {
  const rows = trace({ mode: 'cri', phosTargetMmolKgHr: null, weightKg: null, mainFluidRateMlHr: null });
  assert.deepEqual(drawVolumes(rows), [6.2]);
  assert.ok(rows.some(row => row.math.includes('29.8 mEq/L')));
  assert.ok(rows.every(row => !row.math.includes('/kg/hr')));
});

test('a potassium target already covered by the main fluid needs no KCl draw', () => {
  const rows = trace({ phosTargetMmolKgHr: null, kTargetMeqPerL: 4 });
  assert.deepEqual(drawVolumes(rows), []);
  assert.match(rows.find(row => row.label === 'Potassium target').note, /No KCl is needed/);
  assert.ok(rows.every(row => row.label !== 'KCl in the main bag'));
  assert.ok(rows.some(row => row.label === 'Total delivery'));
});

test('a main fluid that meets the phosphate target adds no CRI stock or pump calculation', () => {
  const rows = trace({ mode: 'cri', phosTargetMmolKgHr: 0.0002, kTargetMeqPerL: null });
  assert.deepEqual(drawVolumes(rows), []);
  assert.ok(rows.every(row => row.label !== 'KPhos CRI pump rate'));
  assert.match(rows.find(row => row.label === 'Total delivery').math, /0\.001 mmol\/kg\/hr/);
});

test('a positive pump setting needs a prepared volume before displaying a CRI walkthrough', () => {
  for (const [weightKg, phosTargetMmolKgHr, criRateMlHr, reason] of [
    [10, 0.00001, null, /rounds to 0 mL/],
    [1, 0.001, 2, /requires 0 mL of KPhos/],
  ]) {
    const input = { ...electrolytes, mode: 'cri', mainFluid: getKPhosBaseFluid('normal-saline'),
      weightKg, phosTargetMmolKgHr, criRateMlHr };
    const plan = calculateKPhosPlan(input);
    assert.ok(plan.criPumpRateMlHr > 0);
    assert.equal(plan.criTotalVolumeMl, 0);
    assert.match(kphosPreparationIssue(plan), reason);
    assert.deepEqual(kphosSteps(input, plan), []);
  }
});
