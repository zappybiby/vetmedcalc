<script lang="ts">
  import { patient } from '../stores/patient';

  type WeightInput = number | '' | undefined;

  let weight: WeightInput = $patient.weightKg ?? '';

  function normalizeWeight(value: WeightInput): number | null {
    if (value == null || value === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  $: patient.update(prev => {
    const weightKg = normalizeWeight(weight);
    return prev.weightKg === weightKg ? prev : { ...prev, weightKg };
  });
</script>

<aside
  class="patient-panel ui-panel mx-auto w-full max-w-[360px] min-w-0 p-2 text-foreground sm:max-w-[390px] sm:p-2.5"
  aria-label="Patient weight"
>
  <label class="patient-weight-field ui-field">
    <span class="ui-label">Patient weight</span>
    <span class="ui-quantity">
      <input
        id="patient-weight"
        class="field-control patient-weight-input"
        type="number"
        min="0"
        step="0.1"
        bind:value={weight}
        inputmode="decimal"
      />
      <span class="ui-unit">kg</span>
    </span>
  </label>
</aside>

<style>
  @media (max-width: 767px) {
    .patient-panel { padding: 6px 8px; }
    .patient-weight-field { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 12px; }
    .patient-weight-field > .ui-label { padding-inline-start: 0; }
  }
  .patient-weight-input {
    font-size: 1.125rem;
    font-weight: 650;
    font-variant-numeric: tabular-nums;
  }

  @media screen and (min-width: 1024px) {
    .patient-panel {
      max-width: var(--weight-panel-width);
      background-color: var(--ui-surface-2);
      border-color: color-mix(in srgb, var(--ui-panel-border), var(--ui-accent-border) 30%);
    }
    .patient-weight-field > .ui-label {
      color: var(--ui-text-100);
      font-size: 1rem;
      font-weight: 650;
      line-height: 1.25;
    }
    .patient-weight-input {
      min-height: 2.4rem;
      font-size: 1.35rem;
      line-height: 1.15;
    }
    .patient-weight-field .ui-unit { font-size: 0.875rem; }
  }
</style>
