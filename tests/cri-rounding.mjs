import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, hmr: false, watch: null } });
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
  ['undiluted', { med: stock(1.2) }, 0.96, '0.230', '4.79'],
  ['target rate', target, 0.96, '0.230', '4.79'],
  ['concentration', concentration, 0.96, '0.230', '4.79'],
  ['fluid limit', cap, 0.95, '0.228', '4.84'],
  ['target rate with fluid limit', { ...target, ...cap }, 0.95, '0.228', '4.84'],
  ['concentration with fluid limit', { ...concentration, ...cap }, 0.95, '0.228', '4.84'],
]) {
  test(route + ' uses the same pump setting for delivery, runtime and label', () => {
    const vm = solve(overrides);
    const card = vm.resultCard;
    assert.equal(card.pumpRateMlPerHr, rate);
    assert.equal(card.pumpRateText, rate.toFixed(2) + ' mL/hr');
    assert.equal(card.deliveredDoseText, dose + ' mg/kg/hr');
    assert.equal(card.runtimeText, runtime + ' hr');
    assert.equal(card.totalVolumeText, '4.60 mL');
    assert.equal(card.doseNoteText, dose === '0.230' ? undefined : 'target 0.230 mg/kg/hr');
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
  const vm = solve({ p: { weightKg: 1 }, desiredDose: 0.12, durationHr: 3.2, targetConcentrationMgMl: 0.13 });
  assert.deepEqual(vm.drawCards.map(draw => draw.volumeText), ['0.16 mL', '2.80 mL']);
  assert.equal(vm.resultCard.pumpRateText, '0.93 mL/hr');
  assert.equal(vm.resultCard.deliveredDoseText, '0.121 mg/kg/hr');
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
