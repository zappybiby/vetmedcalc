<script lang="ts">
  import BatchCPRLabels from './BatchCPRLabels.svelte';
  import CPRCard from './CPRCard.svelte';
  import SegmentedToggle from './SegmentedToggle.svelte';
  import { cprBatchMode } from '../stores/cprUi';
  import { patient } from '../stores/patient';

  let singleCard: { printLabel: () => void };
</script>

<section class="ui-tool-stack" aria-label="CPR labels">
  <div class="flex items-center justify-between gap-2 print:hidden">
    <div class="w-44 min-w-0">
      <SegmentedToggle label="Batch mode" first="Single" second="Batch" secondSelected={$cprBatchMode} onToggle={batch => $cprBatchMode = batch} />
    </div>
    {#if !$cprBatchMode}
      <button type="button" class="ui-button whitespace-nowrap" on:click={() => singleCard.printLabel()} disabled={!$patient.weightKg || !$patient.species}>
        Print label
      </button>
    {/if}
  </div>

  <div hidden={!$cprBatchMode}>
    <BatchCPRLabels />
  </div>

  <div hidden={$cprBatchMode}>
    <CPRCard bind:this={singleCard} />
  </div>
</section>
