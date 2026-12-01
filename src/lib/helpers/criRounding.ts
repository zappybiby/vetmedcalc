// Compare the source value to the midpoint in mL. Multiplying 0.145 by 100
// first would put it just below the 14.5-tick midpoint.
export function roundToIncrement(value: number, increment: number): number {
  const perUnit = 1 / increment;
  const ticks = value * perUnit;
  if (Math.abs(ticks) >= Number.MAX_SAFE_INTEGER) return value;
  if (Number.isInteger(ticks)) return ticks / perUnit;
  const lower = Math.floor(ticks);
  return (value < (lower + 0.5) / perUnit ? lower : lower + 1) / perUnit;
}

// A calculation can land a few floating-point units below a mathematical tie.
// Apply this correction only to derived values, never to an entered pump setting.
export function roundCalculatedToIncrement(value: number, increment: number): number {
  const perUnit = 1 / increment;
  const ticks = value * perUnit;
  const lower = Math.floor(ticks);
  const midpoint = lower + 0.5;
  if (!Number.isInteger(ticks) && Math.abs(ticks - midpoint) < 0.25 && !criValuesDiffer(ticks, midpoint)) {
    return (lower + 1) / perUnit;
  }
  return roundToIncrement(value, increment);
}

export function criValuesDiffer(a: number, b: number): boolean {
  return Math.abs(a - b) > 8 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b));
}

export function doseDifferenceText(ordered: number, delivered: number): string | undefined {
  if (!criValuesDiffer(ordered, delivered)) return undefined;
  const percent = Math.abs((delivered - ordered) / ordered) * 100;
  const direction = delivered > ordered ? 'above' : 'below';
  if (!Number.isFinite(percent)) return `${direction} order`;
  const magnitude = percent < 0.01 ? 'less than 0.01' : Number(percent.toPrecision(3));
  return `${magnitude}% ${direction} order`;
}

export function formatCriMass(mg: number): string {
  const inMicrograms = mg > 0 && mg < 1;
  return `${Number((inMicrograms ? mg * 1000 : mg).toPrecision(6))} ${inMicrograms ? 'mcg' : 'mg'}`;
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

export function roundCalculatedPumpRate(rate: number, maxPumpSetting = Infinity): number {
  return Math.min(roundCalculatedToIncrement(rate, 0.01), maxPumpSetting);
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
