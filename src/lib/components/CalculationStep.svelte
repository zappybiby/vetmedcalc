<script lang="ts">
  export let label: string;
  export let math: string;
  export let explanation: string | undefined = undefined;
  export let note: string | undefined = undefined;
</script>

<li class="calculation-step">
  <div class="step-content">
    <h3 class="ui-section-title">{label}</h3>
    <div class="step-detail">
      {#if explanation}<p class="context">{explanation}</p>{/if}
      <div class="ui-formula expression">
        {#each math.split('\n\n') as block}
          <div class="equation-group">
            {#each block.split('\n') as line}
              <div>{line}</div>
            {/each}
          </div>
        {/each}
      </div>
      <slot />
      {#if note}<p class="context">{note}</p>{/if}
    </div>
  </div>
</li>

<style>
  .calculation-step {
    padding-inline-start: 0.25rem;
    overflow-wrap: anywhere;
  }

  .calculation-step::marker {
    color: var(--ui-text-300);
    font-size: 0.8125rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .calculation-step:not(:first-child) {
    margin-block-start: 0.625rem;
    padding-block-start: 0.625rem;
    border-block-start: 1px solid var(--ui-divider);
  }

  .step-content, .step-detail, .expression, .equation-group {
    display: grid;
    min-width: 0;
  }

  .step-content { gap: 0.25rem; align-items: baseline; }
  .step-detail, .expression { gap: 0.45rem; }
  .equation-group { gap: 0.15rem; text-wrap: pretty; }

  @media (min-width: 768px) {
    .step-content { grid-template-columns: minmax(9rem, 24%) minmax(0, 1fr); column-gap: 1rem; }
  }

  .context {
    color: var(--ui-text-300);
    font-size: 0.875rem;
    line-height: 1.25rem;
  }
</style>
