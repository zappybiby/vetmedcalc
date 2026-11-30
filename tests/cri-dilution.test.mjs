import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, hmr: false } });
after(() => server.close());
const { buildCRIViewModel } = await server.ssrLoadModule('/src/lib/viewmodels/criViewModel.ts');
const { buildCriLabel } = await server.ssrLoadModule('/src/lib/labels/criLabel.ts');
const med = { name: 'Test medication', concentration: { value: 1, units: 'mg/mL' } };
const defaults = {
  p: { weightKg: 10 }, med, desiredDose: 0.2, doseUnit: 'mcg/kg/min',
  durationHr: 12, desiredRateMlPerHr: '',
};
const solve = params => buildCRIViewModel({ ...defaults, ...params });
const near = (actual, expected, tolerance = 1e-8) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} differs from ${expected}`);

test('blank optional fields preserve stock and the existing rate target', () => {
  assert.equal(solve({}).mode, 'stock');
  assert.equal(solve({ desiredRateMlPerHr: 1.5 }).resultCard.pumpRateMlPerHr, 1.5);
});

test('equivalent stock units and dose units give the same concentration plan', () => {
  for (const [doseUnit, desiredDose] of [
    ['mg/kg/hr', 0.012], ['mg/kg/day', 0.288], ['mg/kg/min', 0.0002],
    ['mcg/kg/min', 0.2], ['mcg/kg/hr', 12],
  ]) {
    const vm = solve({ doseUnit, desiredDose, targetConcentrationMgMl: 0.04, concentrationUnit: 'mcg',
      med: { ...med, concentration: { value: 1000, units: 'mcg/mL' } } });
    near(vm.resultCard.pumpRateMlPerHr * vm.resultCard.finalConcentrationMgPerMl, 0.12, 1e-6);
    assert.match(vm.resultCard.finalConcentrationText, /mcg\/mL$/);
    const label = buildCriLabel({ medication: med, viewModel: vm });
    assert.equal(label.deliveryRateText, vm.resultCard.pumpRateText);
    assert.equal(label.finalConcentrationText, vm.resultCard.finalConcentrationText);
  }
});

test('fluid limit alone searches for dilution and applies to the measurable preparation', () => {
  for (const weightKg of [0.7, 2, 10, 47]) {
    for (const maxFluidMlKgDay of [0.8, 3.333, 12]) {
      const vm = solve({ p: { weightKg }, maxFluidMlKgDay, durationHr: 7.3 });
      const rate = parseFloat(vm.resultCard.pumpRateText);
      const stockMl = vm.drawCards[0].volumeMl;
      const totalMl = vm.drawCards.reduce((sum, card) => sum + card.volumeMl, 0);
      const strength = stockMl / totalMl;
      assert.ok(vm.drawCards.length === 2);
      near(strength, vm.resultCard.finalConcentrationMgPerMl);
      assert.ok(rate <= maxFluidMlKgDay * weightKg / 24);
      near(rate * strength / weightKg, 0.012, 2e-7);
      near(parseFloat(vm.resultCard.runtimeText), totalMl / rate, 0.0051);
      assert.ok(vm.alerts.some(a => a.message.includes('is reached at')));
    }
  }
});

test('conflicting targets, invalid entries, and impossible stock suppress instructions', () => {
  for (const params of [
    { maxFluidMlKgDay: 2.4, targetConcentrationMgMl: 0.04 },
    { maxFluidMlKgDay: 2.4, desiredRateMlPerHr: 3 },
    { maxFluidMlKgDay: 0.01 }, { targetConcentrationMgMl: 2 },
    { targetConcentrationMgMl: 0 }, { maxFluidMlKgDay: -1 }, { desiredRateMlPerHr: Infinity },
  ]) {
    const outcome = solve(params);
    assert.ok(outcome.error);
    assert.equal(outcome.resultCard, undefined);
  }
  assert.match(solve({ maxFluidMlKgDay: 2.4, targetConcentrationMgMl: 0.04 }).error, /at least 0.12 mg\/mL/);
});

test('an attainable target at the cap stays within it after draw rounding', () => {
  for (const target of [{ targetConcentrationMgMl: 0.04 }, { desiredRateMlPerHr: 3 }]) {
    const vm = solve({ ...target, maxFluidMlKgDay: 7.2 });
    assert.ok(vm.resultCard.pumpRateMlPerHr <= 3);
    assert.ok(vm.resultCard.finalConcentrationMgPerMl >= 0.04 - 1e-12);
  }
  assert.equal(solve({ targetConcentrationMgMl: 1 }).drawCards.length, 1);
});
