<script lang="ts">
  import CalculationStep from './CalculationStep.svelte';
  import SegmentedToggle from './SegmentedToggle.svelte';
  import ToolDisclosure from './ToolDisclosure.svelte';
  import { calculateRERPlan, type RERPlan } from '../helpers/rer';
  import { patient, type Patient } from '../stores/patient';

  type CalculationRow = { label: string; math: string };

  const DEFAULT_KCAL_PER_ML = 0.9;
  const DEFAULT_RER_FACTOR = 1.0;
  const DEFAULT_INTERVAL_HOURS = 6;
  const continuousRateFormatter = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
    useGrouping: false
  });

  let p: Patient = { weightKg: null, species: '', name: '' };
  $: p = $patient;

  let weightKg: number | null = null;
  $: weightKg = p.weightKg != null && !Number.isNaN(p.weightKg) && p.weightKg > 0 ? p.weightKg : null;

  let continuousFeeding = false;
  let kcalPerMl: number | '' = DEFAULT_KCAL_PER_ML;
  let rerFactor: number | '' = DEFAULT_RER_FACTOR;
  let intervalHours: number | '' = DEFAULT_INTERVAL_HOURS;

  function numeric(value: number | '' | null | undefined): number | null {
    if (value == null || value === '') return null;
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function fmt(value: number | null | undefined, digits = 2): string {
    if (value == null || Number.isNaN(value)) return '—';
    const num = Number(value);
    if (Math.abs(num) < 10 ** -digits) return Number(0).toFixed(digits);
    return num.toFixed(digits);
  }

  function fmtWhole(value: number | null | undefined): string {
    if (value == null || Number.isNaN(value)) return '—';
    return Math.round(Number(value)).toString();
  }

  function fmtCompact(value: number | null | undefined, maxDigits = 2): string {
    if (value == null || Number.isNaN(value)) return '—';
    return Number(Number(value).toFixed(maxDigits)).toString();
  }

  let kcalPerMlValue: number | null = null;
  let rerFactorValue: number | null = null;
  let planIntervalHours: number | null = null;
  $: kcalPerMlValue = numeric(kcalPerMl);
  $: rerFactorValue = numeric(rerFactor);
  // The plan uses the interval only to calculate per-feeding values.
  $: planIntervalHours = continuousFeeding ? DEFAULT_INTERVAL_HOURS : numeric(intervalHours);

  let issues: string[] = [];
  $: {
    const next: string[] = [];

    if (kcalPerMlValue != null && kcalPerMlValue <= 0) {
      next.push('kcal per mL must be greater than 0.');
    }
    if (rerFactorValue != null && rerFactorValue <= 0) {
      next.push('RER factor must be greater than 0.');
    }
    if (planIntervalHours != null && planIntervalHours <= 0) {
      next.push('Interval hours must be greater than 0.');
    }

    issues = next;
  }

  let plan: RERPlan | null = null;
  $: plan = (
    weightKg != null &&
    kcalPerMlValue != null &&
    rerFactorValue != null &&
    planIntervalHours != null &&
    issues.length === 0
  )
    ? calculateRERPlan({
        weightKg,
        kcalPerMl: kcalPerMlValue,
        rerFactor: rerFactorValue,
        intervalHours: planIntervalHours
      })
    : null;

  $: continuousRate = plan ? continuousRateFormatter.format(plan.mlPerHour) : '';

  let calculationRows: CalculationRow[] = [];
  $: calculationRows = plan
    ? [
        {
          label: 'RER',
          math: `RER = 70 × ${fmtCompact(plan.weightKg)}^0.75 = ${fmt(plan.rerKcalPerDay, 2)} kcal/day`
        },
        {
          label: 'Calorie goal',
          math: `Calorie goal = ${fmt(plan.rerKcalPerDay, 2)} kcal/day × ${fmtCompact(plan.rerFactor)} = ${fmt(plan.targetKcalPerDay, 2)} kcal/day`
        },
        {
          label: 'Daily volume',
          math: `Daily volume = ${fmt(plan.targetKcalPerDay, 2)} kcal/day ÷ ${fmt(plan.kcalPerMl, 2)} kcal/mL = ${fmt(plan.totalMlPerDay, 2)} mL/day`
        },
        continuousFeeding
          ? {
              label: 'Continuous rate',
              math: `Continuous rate = ${fmt(plan.totalMlPerDay, 2)} mL/day ÷ 24 hr ≈ ${continuousRate} mL/hr`
            }
          : {
              label: 'Volume per feeding',
              math: `Volume per feeding = ${fmt(plan.totalMlPerDay, 2)} mL/day × ${fmtCompact(plan.intervalHours)} hr ÷ (24 hr/day) ≈ ${fmtWhole(plan.mlPerInterval)} mL`
            }
      ]
    : [];
</script>

<section class="ui-tool-stack text-body" aria-label="Tube Feeding">
  <div class="ui-tool-stack">
    <div class="ui-card min-w-0 ui-card-padding">
      <div class={`grid items-end gap-2 min-[360px]:grid-cols-2 sm:gap-3 ${continuousFeeding ? 'ui-inputs-two' : 'ui-inputs-three xl:grid-cols-3'}`}>
        <div class="col-span-full w-full max-w-[17rem] justify-self-center">
          <SegmentedToggle
            label="Feeding mode"
            first="Intermittent"
            second="Continuous"
            secondSelected={continuousFeeding}
            onToggle={isContinuous => continuousFeeding = isContinuous}
          />
        </div>

        <label class="ui-field">
          <span class="ui-label">Diet density</span>
          <span class="ui-quantity">
            <input
              class="field-control"
              type="number"
              min="0"
              step="0.01"
              bind:value={kcalPerMl}
              inputmode="decimal"
              aria-label="Diet density (kcal/mL)"
              placeholder="e.g., 0.9"
            />
            <span class="ui-unit">kcal/mL</span>
          </span>
        </label>

        <label class="ui-field">
          <span class="ui-label">RER factor</span>
          <input
            class="field-control"
            type="number"
            min="0"
            step="0.01"
            bind:value={rerFactor}
            inputmode="decimal"
            placeholder="e.g., 1.0"
          />
        </label>

        {#if !continuousFeeding}
          <label class="ui-field min-[360px]:col-span-2 xl:col-span-1">
            <span class="ui-label">Interval</span>
            <span class="ui-quantity">
              <input
                class="field-control"
                type="number"
                min="0"
                step="0.25"
                bind:value={intervalHours}
                inputmode="decimal"
                aria-label="Interval (hours)"
                placeholder="e.g., 6"
              />
              <span class="ui-unit">hr</span>
            </span>
          </label>
        {/if}
      </div>

      <div class={`mt-2 ui-meta sm:mt-3 ${continuousFeeding ? 'ui-inputs-two' : 'ui-inputs-three'}`}>
        RER = 70 x kg^0.75, then target kcal/day = RER x factor.
      </div>

      {#if issues.length}
        <div class="mt-2 ui-alert ui-alert-warning sm:mt-3" role="alert">
          {#each issues as issue}
            <div>{issue}</div>
          {/each}
        </div>
      {/if}
    </div>

    {#if plan}
      <div class="ui-tool-stack md:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
        <article class="ui-card ui-card-padding min-w-0" aria-labelledby="feeding-result-heading">
          <h2 class="ui-section-title" id="feeding-result-heading">
            {continuousFeeding ? 'Continuous rate' : `Give every ${fmtCompact(plan.intervalHours)} hr`}
          </h2>
          <div class="ui-result-value mt-1.5">
            {continuousFeeding ? continuousRate : fmtWhole(plan.mlPerInterval)}
            <span class="ui-unit">{continuousFeeding ? 'mL/hr' : 'mL'}</span>
          </div>
          {#if !continuousFeeding}
            <div class="mt-1.5 text-sm text-secondary sm:mt-2">
              Delivers about {fmtWhole(plan.kcalPerInterval)} kcal q{fmtCompact(plan.intervalHours)}h
            </div>
          {/if}
        </article>

        <div class="ui-card ui-card-padding min-w-0">
          <h2 class="ui-section-title">Quick reference</h2>
          <dl class="mt-2 grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2 text-sm sm:mt-3 sm:gap-3">
            <dt class="text-secondary">Calorie goal</dt>
            <dd class="ui-row-value text-right">{fmtWhole(plan.targetKcalPerDay)} <span class="ui-unit">kcal/day</span></dd>
            <dt class="text-secondary">Daily volume</dt>
            <dd class="ui-row-value text-right">{fmtWhole(plan.totalMlPerDay)} <span class="ui-unit">mL/day</span></dd>
            <dt class="text-secondary">Diet density</dt>
            <dd class="ui-row-value text-right">{fmt(plan.kcalPerMl, 2)} <span class="ui-unit">kcal/mL</span></dd>
          </dl>
        </div>
      </div>

      <ToolDisclosure title="Calculation summary">
        <ol class="list-decimal pl-6">
          {#each calculationRows as row}
            <CalculationStep label={row.label} math={row.math} />
          {/each}
        </ol>
      </ToolDisclosure>
    {/if}
  </div>
</section>
