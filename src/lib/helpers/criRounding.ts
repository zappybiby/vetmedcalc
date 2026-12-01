// Use whole increments so decimal half steps round up despite binary arithmetic.
export function roundToIncrement(value: number, increment: number): number {
  const perUnit = 1 / increment;
  const ticks = value * perUnit;
  if (ticks >= Number.MAX_SAFE_INTEGER) return value;
  return Math.round(ticks + Math.abs(ticks) * Number.EPSILON) / perUnit;
}

function decimalParts(value: number) {
  const [coefficient, exponent] = value.toExponential().split('e');
  const digits = coefficient.replace('.', '');
  return { digits: BigInt(digits), exponent: Number(exponent) - (digits.length - 1) };
}

export function maxPumpRateForFluidLimit(dailyMlKg: number, weightKg: number): number {
  // Floor (daily mL/kg × kg × 100) / 24 in decimal so an exact hundredth survives the cap.
  const daily = decimalParts(dailyMlKg);
  const weight = decimalParts(weightKg);
  const exponent = daily.exponent + weight.exponent + 2;
  const numerator = daily.digits * weight.digits * 10n ** BigInt(Math.max(0, exponent));
  const denominator = 24n * 10n ** BigInt(Math.max(0, -exponent));
  const hundredths = numerator / denominator;
  return Number(`${hundredths}e-2`);
}

export function roundPumpRate(rate: number, maxPumpSetting = Infinity): number {
  return Math.min(roundToIncrement(rate, 0.01), maxPumpSetting);
}

// Keep small doses and concentrations readable when fixed decimals would lose precision.
export function formatCriValue(value: number, decimals = 2): string {
  const fixed = value.toFixed(decimals);
  if (Math.abs(value) < 10 ** (2 - decimals)) {
    const significant = Number(value.toPrecision(3));
    if (Number(fixed) !== significant) return String(significant);
  }
  return fixed;
}
