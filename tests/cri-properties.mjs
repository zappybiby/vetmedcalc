import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null } });
after(() => server.close());
const { buildCRIViewModel } = await server.ssrLoadModule('/src/lib/viewmodels/criViewModel.ts');
const { buildCriLabel } = await server.ssrLoadModule('/src/lib/labels/criLabel.ts');
const { optimizeDrugBag } = await server.ssrLoadModule('/src/lib/helpers/drugInBag.ts');
const { SYRINGES } = await server.ssrLoadModule('/src/lib/definitions/syringes.ts');

// Numerical fixtures only. Stock units, species ranges and dilution examples come from the supplied cases.
const references = [
  { name: 'Dexmedetomidine', stock: 500, stockUnit: 'mcg/mL', unit: 'mcg/kg/hr', range: [0.5, 2], dilutions: [0.01] },
  { name: 'Dobutamine', species: 'dog', stock: 12.5, unit: 'mcg/kg/min', range: [5, 20], dilutions: [1] },
  { name: 'Dobutamine', species: 'cat', stock: 12.5, unit: 'mcg/kg/min', range: [1, 5], dilutions: [1] },
  { name: 'Furosemide', species: 'dog', stock: 50, unit: 'mg/kg/hr', range: [0.1, 1] },
  { name: 'Furosemide', species: 'cat', stock: 50, unit: 'mg/kg/hr', range: [0.1, 0.5] },
  { name: 'Fentanyl', stock: 50, stockUnit: 'mcg/mL', unit: 'mcg/kg/hr', range: [2, 5] },
  { name: 'Ketamine', stock: 100, unit: 'mcg/kg/min', range: [2, 10] },
  { name: 'Metoclopramide', stock: 5, unit: 'mg/kg/day', range: [1, 2] },
  { name: 'Norepinephrine', stock: 1, unit: 'mcg/kg/min', range: [0.2, 1.5], dilutions: [0.066, 0.1] },
  { name: 'Dopamine', stock: 40, unit: 'mcg/kg/min', range: [0.5, 10] },
];

const mgKgHrPerUnit = { 'mg/kg/hr': 1, 'mg/kg/min': 60, 'mg/kg/day': 1 / 24, 'mcg/kg/hr': 1 / 1000, 'mcg/kg/min': 60 / 1000 };
const stockStrength = ref => ref.stock / (ref.stockUnit === 'mcg/mL' ? 1000 : 1);

function generator(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

function near(actual, expected) {
  const tolerance = 1e-10 * Math.max(1, Math.abs(expected));
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
}

function checkPrinted(text, expected, unit) {
  const [digits, actualUnit] = text.split(' ');
  assert.equal(actualUnit, unit);
  const [mantissa, exponent = 0] = digits.toLowerCase().split('e');
  const decimals = (mantissa.split('.')[1] ?? '').length;
  const lastPlace = 10 ** (Number(exponent) - decimals);
  assert.ok(Number(digits) > 0 && Math.abs(Number(digits) - expected) <= lastPlace / 2 + 1e-10,
    `${text} should represent ${expected} ${unit}`);
}

function checkSingle(ref, input) {
  const vm = buildCRIViewModel(input);
  assert.ok(vm?.resultCard, vm?.error);
  const card = vm.resultCard;
  const stockDraw = vm.drawCards.find(draw => draw.kind === 'stock');
  for (const draw of vm.drawCards) {
    const syringe = SYRINGES.find(s => s.label === draw.syringeText);
    assert.ok(syringe, draw.syringeText);
    assert.ok(draw.volumeMl > 0);
    near(draw.volumeMl / syringe.incrementMl, Math.round(draw.volumeMl / syringe.incrementMl));
    near(parseFloat(draw.volumeText), draw.volumeMl);
    assert.equal(draw.fills ?? 1, Math.ceil(Math.round(draw.volumeMl * 100) / (100 * syringe.sizeCc)));
  }
  const volume = vm.drawCards.reduce((total, draw) => total + draw.volumeMl, 0);
  const mg = stockDraw.volumeMl * stockStrength(ref);
  const strength = mg / volume;
  const rate = card.pumpRateMlPerHr;
  const actualDose = strength * rate / input.p.weightKg / mgKgHrPerUnit[input.doseUnit];
  const requiredMgHr = input.desiredDose * mgKgHrPerUnit[input.doseUnit] * input.p.weightKg;
  const requestedRate = input.desiredRateMlPerHr || requiredMgHr / strength;
  near(card.totalVolumeMl, volume);
  near(stockDraw.massMg, mg);
  near(card.finalConcentrationMgPerMl, strength);
  near(rate * 100, Math.round(rate * 100));
  const cap = input.maxFluidMlKgDay ? input.maxFluidMlKgDay * input.p.weightKg / 24 : Infinity;
  assert.ok(rate <= cap + 1e-12);
  const closestAvailable = Math.min(requestedRate, Math.floor(cap * 100) / 100);
  assert.ok(Math.abs(rate - closestAvailable) <= 0.005 + 1e-12, `pump ${rate} for ${closestAvailable} mL/hr`);
  checkPrinted(card.deliveredDoseText, actualDose, input.doseUnit);
  if (Math.abs(actualDose / input.desiredDose - 1) > 1e-10) {
    assert.match(card.doseNoteText, actualDose > input.desiredDose ? /above/ : /below/);
  }
  checkPrinted(card.runtimeText, volume / rate, 'hr');
  checkPrinted(card.fluidMlKgDayText, 24 * rate / input.p.weightKg, 'mL/kg/day');
  checkPrinted(card.deliveredMgPerHrText, strength * rate, 'mg/hr');
  const inMcg = input.concentrationUnit === 'mcg';
  checkPrinted(card.finalConcentrationText, strength * (inMcg ? 1000 : 1), inMcg ? 'mcg/mL' : 'mg/mL');
  const target = input.targetConcentrationMgMl;
  if (target && Math.abs(strength / target - 1) > 1e-10) {
    assert.match(card.concentrationNoteText, strength > target ? /above/ : /below/);
  }
  const label = buildCriLabel({ medication: input.med, viewModel: vm });
  assert.equal(label.deliveryRateText, card.pumpRateText);
  assert.equal(label.deliveryDoseText, card.deliveredDoseText);
  assert.equal(label.finalConcentrationText, card.finalConcentrationText);
}

const seed = Number(process.env.CRI_TEST_SEED ?? 0xc0122026);
assert.ok(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff, 'CRI_TEST_SEED must be an unsigned 32-bit integer');
for (const [index, ref] of references.entries()) {
  const fixture = [ref.name, ref.species].filter(Boolean).join(' ');
  test(`${fixture} endpoints and intermediate order, all six CRI modes (seed ${seed + index})`, () => {
    const random = generator(seed + index);
    const [low, high] = ref.range;
    for (const desiredDose of [low, low + random() * (high - low), high]) {
      const weightKg = ref.species === 'cat' ? 4 + random() * 2 : 12 + random() * 8;
      const input = {
        p: { weightKg, species: ref.species }, med: { name: ref.name, concentration: { value: ref.stock, units: ref.stockUnit ?? 'mg/mL' } },
        desiredDose, doseUnit: ref.unit, desiredRateMlPerHr: '', durationHr: 4 + random() * 6,
      };
      for (const target of ref.dilutions ?? [stockStrength(ref) / 5]) {
        const desiredRateMlPerHr = desiredDose * mgKgHrPerUnit[ref.unit] * weightKg / target;
        const maxFluidMlKgDay = (desiredRateMlPerHr + 0.01) * 24 / weightKg;
        const strength = { targetConcentrationMgMl: target, concentrationUnit: 'mcg' };
        for (const overrides of [{}, { desiredRateMlPerHr }, strength, { maxFluidMlKgDay }, { desiredRateMlPerHr, maxFluidMlKgDay }, { ...strength, maxFluidMlKgDay }]) {
          const sample = { ...input, ...overrides };
          assert.doesNotThrow(() => checkSingle(ref, sample), JSON.stringify(sample));
        }
      }
    }
  });
}

test('equivalent orders in all five units give the same preparation and pump setting', () => {
  for (const ref of references) {
    const input = {
      p: { weightKg: 8 }, med: { name: ref.name, concentration: { value: ref.stock, units: ref.stockUnit ?? 'mg/mL' } },
      desiredRateMlPerHr: 2.5, durationHr: 12, desiredDose: ref.range[1], doseUnit: ref.unit,
    };
    const baseline = buildCRIViewModel(input);
    const mgKgHr = input.desiredDose * mgKgHrPerUnit[input.doseUnit];
    for (const [unit, factor] of Object.entries(mgKgHrPerUnit)) {
      const converted = buildCRIViewModel({ ...input, desiredDose: mgKgHr / factor, doseUnit: unit });
      near(converted.resultCard.pumpRateMlPerHr, baseline.resultCard.pumpRateMlPerHr);
      assert.deepEqual(converted.drawCards.map(draw => draw.volumeMl), baseline.drawCards.map(draw => draw.volumeMl), `${ref.name}: ${unit}`);
    }
  }
});

function checkBag(input) {
  const { plan, error } = optimizeDrugBag(input);
  assert.ok(plan, error);
  near(plan.rate / input.increment, Math.round(plan.rate / input.increment));
  const deliveredHours = plan.hours;
  const volume = input.bagMl;
  near(deliveredHours, volume / plan.rate);
  if (input.mode === 'rate') assert.ok(Math.abs(plan.rate - input.rateMlHr) <= input.increment / 2 + 1e-12);
  else assert.ok(deliveredHours >= input.durationHr - 10 / 60 - 1e-12 && deliveredHours <= input.durationHr + 30 / 60 + 1e-12);
  assert.equal(plan.drugs.length, input.drugs.length);
  const draws = plan.drugs.map((drug, index) => {
    const order = input.drugs[index];
    assert.ok(drug.draw > 0);
    near(drug.draw / drug.syringe.incrementMl, Math.round(drug.draw / drug.syringe.incrementMl));
    const idealDraw = order.doseMgKgHr * input.weightKg * deliveredHours / order.concentrationMgMl;
    near(drug.rawDraw, idealDraw);
    assert.ok(Math.abs(drug.draw - idealDraw) <= drug.syringe.incrementMl / 2 + 1e-12);
    assert.equal(drug.fills, Math.ceil(Math.round(drug.draw * 100) / (100 * drug.syringe.sizeCc)));
    const drawnMass = drug.draw * order.concentrationMgMl;
    const actual = drawnMass / deliveredHours / input.weightKg;
    near(drug.bagConcentrationMgMl, drawnMass / volume);
    near(drug.deliveredMgKgHr, actual);
    near(drug.errorPct, (actual - order.doseMgKgHr) / order.doseMgKgHr * 100);
    return drug.draw;
  });
  const hundredths = draws.reduce((sum, draw) => sum + Math.round(100 * draw), 0);
  near(plan.totalDraw, hundredths / 100);
  assert.equal(plan.removalMl, Math.ceil(hundredths / 100));
  assert.ok(plan.removalMl <= input.bagMl);
  near(plan.worstErrorPct, Math.max(...plan.drugs.map(drug => Math.abs(drug.errorPct))));
}

test(`generated multi-drug orders conserve mass at both pump precisions (seed ${seed})`, () => {
  const random = generator(seed);
  for (let sample = 0; sample < 64; sample++) {
    const drugCount = 1 + sample % 5;
    const drugs = Array.from({ length: drugCount }, (_, index) => {
      const ref = references[(sample + index) % references.length];
      const [low, high] = ref.range;
      return { doseMgKgHr: (low + random() * (high - low)) * mgKgHrPerUnit[ref.unit], concentrationMgMl: stockStrength(ref) };
    });
    const weightKg = 8 + random() * 12;
    const bagMl = [125, 250, 500][sample % 3];
    const durationHr = [4, 5, 8][sample % 3];
    for (const increment of [1, 0.1]) {
      for (const settings of [{ mode: 'rate', rateMlHr: bagMl / durationHr + 0.05 }, { mode: 'duration', durationHr }]) {
        const input = { weightKg, bagMl, drugs, increment, ...settings };
        assert.doesNotThrow(() => checkBag(input), `case ${sample}: ${JSON.stringify(input)}`);
      }
    }
  }
});

test('single and multi round the same draw at and either side of every syringe half mark', () => {
  for (const [rawDraw, halfStep, expected] of [[0.145, 0.005, 0.15], [1.05, 0.05, 1.1], [3.1, 0.1, 3.2],
    [6.1, 0.1, 6.2], [12.5, 0.5, 13], [35.5, 0.5, 36]]) {
    for (const offset of [-0.000001, 0, 0.000001]) {
      const requested = rawDraw + offset;
      const { plan } = optimizeDrugBag({ weightKg: 1, bagMl: 100, mode: 'rate', rateMlHr: 100, increment: 1,
        drugs: [{ doseMgKgHr: requested, concentrationMgMl: 1 }] });
      const single = buildCRIViewModel({ p: { weightKg: 1 }, med: { name: 'Custom', concentration: { value: 1, units: 'mg/mL' } },
        doseUnit: 'mg/kg/hr', desiredDose: 1, durationHr: requested, desiredRateMlPerHr: '' });
      const mark = offset < 0 ? expected - 2 * halfStep : expected;
      near(plan.drugs[0].draw, mark);
      near(single.drawCards[0].volumeMl, mark);
    }
  }
});

test('pump midpoints round up; a setting that rounds to zero produces no preparation', () => {
  for (const increment of [0.01, 0.1, 1]) {
    const unitsPerMl = 1 / increment;
    for (const lower of [0, 1, 9, 17, 100]) {
      const midpoint = (2 * lower + 1) / (2 * unitsPerMl);
      for (const offset of [-0.000001, 0, 0.000001]) {
        const rate = midpoint + offset;
        const expected = (lower + (offset < 0 ? 0 : 1)) / unitsPerMl;
        const dose = rate * 0.1;
        const result = increment === 0.01
          ? buildCRIViewModel({ p: { weightKg: 1 }, med: { name: 'Custom', concentration: { value: 1, units: 'mg/mL' } },
            doseUnit: 'mg/kg/hr', desiredDose: dose, durationHr: 24, desiredRateMlPerHr: rate })
          : optimizeDrugBag({ weightKg: 1, bagMl: 10, mode: 'rate', rateMlHr: rate, increment,
            drugs: [{ doseMgKgHr: dose, concentrationMgMl: 1 }] });
        if (expected === 0) {
          assert.ok(result.error && !result.resultCard && !result.plan);
        } else {
          assert.equal(result.resultCard?.pumpRateMlPerHr ?? result.plan?.rate, expected, `${rate} at ${increment}`);
        }
      }
    }
  }
});
