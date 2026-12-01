import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null } });
after(() => server.close());
const { buildCRIViewModel } = await server.ssrLoadModule('/src/lib/viewmodels/criViewModel.ts');
const { buildCriLabel } = await server.ssrLoadModule('/src/lib/labels/criLabel.ts');

const stock = value => ({ name: 'Test stock', concentration: { value, units: 'mg/mL' } });
const inputs = {
  p: { weightKg: 5 }, med: stock(2.4), desiredDose: 0.23, doseUnit: 'mg/kg/hr',
  durationHr: 4.8, desiredRateMlPerHr: '',
};
const solve = overrides => buildCRIViewModel({ ...inputs, ...overrides });
const target = { desiredRateMlPerHr: 0.958333 };
const concentration = { targetConcentrationMgMl: 1.2 };
const cap = { maxFluidMlKgDay: 4.6 }; // 0.958333… mL/hr at 5 kg

for (const [route, overrides, rate, dose, runtime] of [
  ['Undiluted stock drug', { med: stock(1.2) }, 0.96, '0.230', '4.79'],
  ['Target pump rate', target, 0.96, '0.230', '4.79'],
  ['Target concentration', concentration, 0.96, '0.230', '4.79'],
  ['Fluid limit only', cap, 0.95, '0.228', '4.84'],
  ['Target pump rate · fluid limit', { ...target, ...cap }, 0.95, '0.228', '4.84'],
  ['Target concentration · fluid limit', { ...concentration, ...cap }, 0.95, '0.228', '4.84'],
]) {
  test(route + ' uses the same pump setting for delivery, runtime and label', () => {
    const vm = solve(overrides);
    const card = vm.resultCard;
    assert.equal(card.pumpRateMlPerHr, rate);
    assert.equal(card.pumpRateText, rate.toFixed(2) + ' mL/hr');
    assert.equal(card.deliveredDoseText, dose + ' mg/kg/hr');
    assert.equal(card.runtimeText, runtime + ' hr');
    assert.equal(card.totalVolumeText, '4.60 mL');
    const actualDose = card.finalConcentrationMgPerMl * rate / inputs.p.weightKg;
    assert.match(card.doseNoteText, /target 0\.230 mg\/kg\/hr/);
    assert.ok(card.doseNoteText.includes(actualDose > inputs.desiredDose ? 'above' : 'below'));
    assert.equal(vm.stepByStep.method, route);
    const step = vm.stepByStep.rows.find(row => row.label === 'Delivered dose');
    assert.ok(step.math.includes(card.pumpRateText) && step.math.includes(card.deliveredDoseText));
    const label = buildCriLabel({ medication: overrides.med ?? inputs.med, viewModel: vm });
    assert.equal(label.deliveryRateText, card.pumpRateText);
    assert.equal(label.deliveryDoseText, card.deliveredDoseText);
  });
}

test('decimal half steps round up and a fluid cap can only round down', () => {
  assert.equal(solve({ desiredRateMlPerHr: 1.005 }).resultCard.pumpRateMlPerHr, 1.01);
  for (const [limit, rate] of [[1.005, 1], [0.29, 0.29], [0.28999, 0.28], [0.01, 0.01]]) {
    const vm = solve({ p: { weightKg: 24 }, maxFluidMlKgDay: limit, desiredRateMlPerHr: limit, desiredDose: 0.0001 });
    assert.equal(vm.resultCard.pumpRateMlPerHr, rate);
    assert.ok(rate <= limit);
  }
});

test('concentration rounds the rate for the measured mixture after syringe rounding', () => {
  const vm = solve({ p: { weightKg: 1 }, desiredDose: 0.12, durationHr: 3.2, targetConcentrationMgMl: 0.13, concentrationUnit: 'mcg' });
  assert.deepEqual(vm.drawCards.map(draw => draw.volumeText), ['0.16 mL', '2.80 mL']);
  assert.equal(vm.resultCard.pumpRateText, '0.93 mL/hr');
  assert.equal(vm.resultCard.deliveredDoseText, '0.121 mg/kg/hr');
  const steps = vm.stepByStep.rows;
  const targetStep = steps.find(step => step.label === 'Rate at the target concentration');
  assert.match(targetStep.math, /130 mcg\/mL .*0\.13 mg\/mL/);
  assert.deepEqual(steps.flatMap(step => step.draws ?? []).map(draw => draw.actual.toFixed(2)), ['0.16', '2.80']);
  assert.match(steps.find(step => step.label === 'Pump rate after rounding the draws').math, /0\.93 mL\/hr/);
});

test('all routes reject a zero pump setting or an unmeasurable stock draw', () => {
  for (const overrides of [
    { desiredDose: 0.001 }, { desiredRateMlPerHr: 0.004 },
    { desiredDose: 0.001, targetConcentrationMgMl: 2.4 },
    { desiredDose: 0.001, maxFluidMlKgDay: 0.03 },
    { durationHr: 0.001 },
  ]) {
    const vm = solve(overrides);
    assert.match(vm.error, /rounds to 0|less than 0.01/);
    assert.equal(vm.resultCard, undefined);
  }
});

test('fluid caps preserve exact hundredths and reject the next smaller decimal', () => {
  for (const [daily, expected] of [[2.4, 0.05], [2.3999999999999995, 0.04]]) {
    const vm = solve({ p: { weightKg: 0.5 }, maxFluidMlKgDay: daily, desiredDose: 0.0001, durationHr: 24,
      desiredRateMlPerHr: 0.04999999999999999 });
    assert.equal(vm.resultCard.pumpRateMlPerHr, expected);
  }
});

test('stock draw uses the rounded rate and rounds a half syringe increment up', () => {
  const vm = solve({ p: { weightKg: 1 }, med: stock(1), desiredDose: 0.014, durationHr: 14.5 });
  assert.equal(vm.resultCard.pumpRateText, '0.01 mL/hr');
  assert.equal(vm.drawCards[0].volumeText, '0.15 mL');
  assert.equal(vm.resultCard.runtimeText, '15.00 hr');
  assert.equal(vm.resultCard.deliveredDoseText, '0.010 mg/kg/hr');
});

test('small positive doses and strengths remain visible on screen and in print', () => {
  const med = stock(0.00000002);
  const vm = solve({ med, desiredDose: 0.000000004 });
  const label = buildCriLabel({ medication: med, viewModel: vm });
  assert.equal(parseFloat(vm.resultCard.finalConcentrationText), 0.00000002);
  assert.equal(parseFloat(label.deliveryDoseText), 0.000000004);
  assert.equal(parseFloat(label.sourceConcentrationText), 0.00002);
  assert.ok(parseFloat(label.stockMassText) > 0);
});

test('conflicting targets stay invalid before rounding', () => {
  assert.match(solve({ desiredRateMlPerHr: 0.959, ...cap }).error, /fluid limit/);
  assert.match(solve({ targetConcentrationMgMl: 1.19, ...cap }).error, /fluid limit/);
});

test('a fixed rate that requires stronger stock explains the attainable dose', () => {
  const vm = solve({ p: { weightKg: 1 }, med: stock(1), desiredDose: 2, durationHr: 4, desiredRateMlPerHr: 1 });
  assert.equal(vm.resultCard.pumpRateMlPerHr, 1);
  assert.ok(vm.stepByStep.rows.some(row => row.math.includes('1 mg/hr at the selected rate')));
  const delivery = vm.stepByStep.rows.find(row => row.label === 'Delivered dose');
  assert.match(delivery.note, /50% below/);
});

test('equivalent stock preparations round halfway draws up in all three target modes', () => {
  const order = { p: { weightKg: 1 }, med: stock(1), desiredDose: 1, durationHr: 1.05 };
  for (const mode of [{}, { desiredRateMlPerHr: 1 }, { targetConcentrationMgMl: 1 }]) {
    const vm = solve({ ...order, ...mode });
    assert.equal(vm.drawCards.length, 1);
    assert.equal(vm.drawCards[0].volumeMl, 1.1);
    assert.equal(vm.resultCard.pumpRateMlPerHr, 1);
    assert.equal(vm.resultCard.runtimeText, '1.10 hr');
    assert.equal(vm.resultCard.doseNoteText, undefined);
    assert.match(vm.resultCard.runtimeNoteText, /min longer/);
  }
});

test('a pump setting larger than the required rate flags the first available tick', () => {
  const vm = solve({ p: { weightKg: 1 }, med: stock(1), desiredDose: 0.006, durationHr: 5 });
  assert.equal(vm.resultCard.pumpRateMlPerHr, 0.01);
  assert.match(vm.resultCard.doseNoteText, /above/);
  assert.ok(vm.alerts.some(a => a.severity === 'warn' && /first pump setting/.test(a.message)));
});

test('a nonbinding limit gives the same insufficient-strength warning at a fixed rate', () => {
  const order = { p: { weightKg: 1 }, med: stock(0.0000000001), desiredDose: 0.0000000002, durationHr: 4, desiredRateMlPerHr: 1 };
  const uncapped = solve(order);
  const capped = solve({ ...order, maxFluidMlKgDay: 72 });
  assert.deepEqual(uncapped.alerts, capped.alerts);
  assert.deepEqual(capped.drawCards, uncapped.drawCards);
  assert.match(capped.resultCard.doseNoteText, /50% below/);
  assert.ok(capped.alerts.some(a => a.severity === 'warn' && /undiluted stock drug/.test(a.message)));
});

test('explicit concentration targets report the measured strength difference in the chosen unit', () => {
  const vm = solve({ p: { weightKg: 1 }, desiredDose: 0.12, durationHr: 3.2, targetConcentrationMgMl: 0.13, concentrationUnit: 'mcg' });
  assert.match(vm.resultCard.concentrationNoteText, /130(?:\.0+)? mcg\/mL/);
  assert.match(vm.resultCard.concentrationNoteText, /below/);
  assert.deepEqual(vm.alerts, []);
});

test('a cap message appears only when it changes the selected pump tick', () => {
  const order = { p: { weightKg: 1 }, med: stock(1), desiredDose: 0.2, desiredRateMlPerHr: 1.009 };
  const fits = solve({ ...order, maxFluidMlKgDay: 48 });
  assert.deepEqual(fits.alerts, []);
  assert.equal(fits.resultCard.pumpRateNoteText, 'Requested 1.009 mL/hr · pump increment 0.01 mL/hr');
  const limited = solve({ ...order, maxFluidMlKgDay: 24.216 });
  assert.equal(limited.resultCard.pumpRateMlPerHr, 1);
  assert.equal(limited.resultCard.pumpRateNoteText, undefined);
  assert.ok(limited.alerts.some(a => a.message.includes('1.01 mL/hr exceeds the fluid limit')));
});

test('a calculated stock volume below the first syringe graduation identifies the actual draw', () => {
  const vm = solve({ p: { weightKg: 1 }, med: stock(50), desiredDose: 0.1, durationHr: 1, desiredRateMlPerHr: 1 });
  assert.equal(vm.drawCards[0].volumeMl, 0.01);
  assert.ok(vm.alerts.some(a => a.severity === 'warn' && /0\.002 mL is below the first syringe mark of 0\.01 mL/.test(a.message)));
});

test('invalid entries and unrepresentable derived quantities never produce instructions', () => {
  for (const overrides of [
    { p: { weightKg: -1 } }, { desiredDose: Infinity }, { durationHr: 0 },
    { desiredRateMlPerHr: 1, targetConcentrationMgMl: 0.5 },
    { desiredDose: 1e300 }, { durationHr: 1e300 }, { desiredRateMlPerHr: 1e200 },
  ]) assert.ok(solve(overrides).error);
  assert.equal(solve({ desiredDose: '' }), null);
});
