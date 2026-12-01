<script lang="ts" context="module">
  let nextId = 0;
</script>

<script lang="ts">
  const name = `segmented-choice-${nextId++}`;
  export let label: string;
  export let first: string;
  export let second: string;
  export let secondSelected: boolean | null;
  export let onToggle: (secondSelected: boolean) => void;
  export let testId: string | undefined = undefined;
</script>

<div class="segmented" role="radiogroup" aria-label={label} data-testid={testId}>
  {#each [first, second] as option, index}
    <label class="segment">
      <input type="radio" {name} value={option} checked={secondSelected === (index === 1)}
        on:change={() => onToggle(index === 1)} />
      <span class="ui-choice">{option}</span>
    </label>
  {/each}
</div>

<style>
  .segmented {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    min-width: 0;
    border-radius: 8px;
    background: var(--ui-field-bg);
    box-shadow: inset 0 0 0 1px var(--ui-field-border);
  }

  .segment { position: relative; display: grid; min-width: 0; }

  .segment input {
    position: absolute;
    inset: 0;
    z-index: 1;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  .segment .ui-choice {
    min-height: var(--ui-control-height);
    padding: 3px 6px;
  }

  .segment input:focus-visible + span {
    position: relative;
    z-index: 2;
    outline: 2px solid var(--ui-accent-border);
    outline-offset: 2px;
    pointer-events: none;
  }
</style>
