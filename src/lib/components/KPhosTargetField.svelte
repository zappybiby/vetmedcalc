<script lang="ts">
  import SegmentedToggle from './SegmentedToggle.svelte';
  import type { KPhosMode, KPhosPhosTargetBasis } from '../helpers/kphos';

  export let electrolyte: 'phosphate' | 'potassium';
  export let mode: KPhosMode;
  export let basis: KPhosPhosTargetBasis;
  export let value: number | '';

  const fields = {
    phosphate: { name: 'Phosphate', prefix: 'phos', unit: 'mmol/kg/hr', step: 0.001, source: 'from KPhos' },
    potassium: { name: 'Potassium', prefix: 'k', unit: 'mEq/L', step: 1, source: 'from KPhos and KCl' },
  };
  $: field = fields[electrolyte];
  $: id = `kphos-${field.prefix}-target`;
  $: addedPhrase = mode === 'bag' ? 'added to' : field.source;
  $: phrase = basis === 'added' ? addedPhrase : 'from all sources';
  $: suffix = mode === 'cri' ? '' : basis === 'added' ? ' the bag' : ' in the bag';
</script>

<div class="target-pair" role="group" aria-label={`${field.name} target settings`}>
  <div class="ui-field">
    <label class="ui-label lg:hidden" for={id}>{field.name} target</label>
    <div class="ui-label hidden lg:block">
      <label for={id}>Target <strong class="uppercase">{electrolyte}</strong></label>
      <button type="button" class="ui-inline-switch" aria-label={`Target ${electrolyte} ${phrase}${suffix}`}
        title={`Switch to ${basis === 'added' ? 'total' : 'added'} ${electrolyte}`}
        on:click={() => basis = basis === 'added' ? 'total' : 'added'}>{phrase}</button>{suffix}
    </div>
    <label class="ui-quantity">
      <input {id} class="field-control" type="number" min="0" step={field.step} inputmode="decimal" placeholder="Optional"
        aria-label={`${basis === 'added' ? 'Added' : 'Total'} ${electrolyte} target (${field.unit})`} bind:value />
      <span class="ui-unit" aria-hidden="true">{field.unit}</span>
    </label>
  </div>
  <div class="ui-field lg:hidden">
    <span class="ui-label">{field.name} basis</span>
    <SegmentedToggle label={`${field.name} calculation mode`} testId={`${field.prefix}-target-basis`}
      first={mode === 'bag' ? 'Added\nto bag' : 'Added\nonly'} second={mode === 'bag' ? 'Total\nin bag' : 'All\nsources'}
      secondSelected={basis === 'total'} onToggle={total => basis = total ? 'total' : 'added'} />
  </div>
</div>

<style>
  .target-pair {
    display: grid;
    min-width: 0;
    grid-template-columns: minmax(0, 1fr) min(40%, 8rem);
    gap: var(--ui-group-gap);
  }
  .target-pair :global(.ui-choice) {
    white-space: pre-line;
    line-height: 1.15;
    padding-block: 1px;
  }
  @media (min-width: 1024px) {
    .target-pair { grid-template-columns: minmax(0, 1fr); }
  }
</style>
