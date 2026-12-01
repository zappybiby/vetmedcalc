<script lang="ts">
  import { onMount } from 'svelte';
  import christmas from '../../assets/branding/seasonal/christmas.svg?no-inline';
  import easter from '../../assets/branding/seasonal/easter.svg?no-inline';
  import earthDay from '../../assets/branding/seasonal/earth-day.svg?no-inline';
  import fourthOfJuly from '../../assets/branding/seasonal/fourth-of-july.svg?no-inline';
  import halloween from '../../assets/branding/seasonal/halloween.svg?no-inline';
  import newYear from '../../assets/branding/seasonal/new-year.svg?no-inline';
  import superBowl from '../../assets/branding/seasonal/super-bowl.svg?no-inline';
  import thanksgiving from '../../assets/branding/seasonal/thanksgiving.svg?no-inline';
  import valentines from '../../assets/branding/seasonal/valentines.svg?no-inline';
  import logoDark from '../../assets/branding/vetmedcalc-logo-dark.svg';
  import logoLight from '../../assets/branding/vetmedcalc-logo-light.svg';
  import { getLogoSeason, type LogoSeason } from '../helpers/logoSeason';

  const seasonalOverlays: Record<Exclude<LogoSeason, 'regular'>, string> = {
    'new-year': newYear,
    valentines,
    'super-bowl': superBowl,
    easter,
    'earth-day': earthDay,
    'fourth-of-july': fourthOfJuly,
    halloween,
    thanksgiving,
    christmas,
  };

  let season = getLogoSeason(new Date());
  $: overlay = season === 'regular' ? undefined : seasonalOverlays[season];

  onMount(() => {
    let timer: number;

    function updateSeason() {
      const now = new Date();
      season = getLogoSeason(now);

      const nextUpdate = new Date(now);
      nextUpdate.setHours(now.getHours() < 12 ? 12 : 24, 0, 0, 0);
      timer = window.setTimeout(updateSeason, nextUpdate.getTime() - now.getTime());
    }

    updateSeason();
    return () => window.clearTimeout(timer);
  });
</script>

<svg
  class="brand-logo"
  width="1208"
  height="356"
  viewBox="0 0 1208 356"
  role="img"
  aria-label="Brian's VetMedCalc"
  data-season={season}
>
  <image class="brand-logo-dark" href={logoDark} width="1208" height="356" />
  <image class="brand-logo-light" href={logoLight} width="1208" height="356" />

  {#if overlay}
    {#each [1, 2, 3, 4] as index}
      <use class="decoration" href={`${overlay}#decoration-${index}`} />
    {/each}
    <use href={`${overlay}#headwear`} />
  {:else}
    <path
      class="decoration emphasis"
      d="M992.5,76.32C984.87,75.65 984,75.21 984,71.98L984,69 987.94,69.00C990.11,69 992.16,68.55 992.5,68.00C993.5,66.38 1000.7,66.78 1001.36,68.50C1001.72,69.44 1003.25,70 1005.47,70.00L1009,70 1009,73.50L1009,77 1002.75,76.83C999.31,76.74 994.7,76.51 992.5,76.32ZM972.67,55.33C971.28,53.94 972.03,49.81 973.75,49.34C974.71,49.08 976.62,47.34 978,45.46C979.38,43.59 980.86,42.04 981.29,42.03C981.72,42.01 983.77,40.16 985.85,37.92L989.61,33.84 993.06,34.17L996.5,34.5 996.81,37.76C997.03,40.04 996.64,41.2 995.52,41.63C994.63,41.97 992.14,43.99 989.99,46.13C987.84,48.26 985.61,50 985.04,50.00C984.47,50 984,50.67 984,51.50C984,52.33 983.31,53 982.47,53.00C981.63,53 980.68,53.67 980.36,54.50C979.78,56.01 973.98,56.64 972.67,55.33ZM952.36,39.49C951.71,37.79 952.75,29.56 953.94,27.10C954.36,26.22 955.55,23.75 956.59,21.61C957.62,19.47 958.48,17.04 958.48,16.22C958.51,13.99 961.34,12.62 964.35,13.37L967,14.04 967,17.90C967,20.11 966.36,22.29 965.5,23.00C964.67,23.68 964,24.75 964,25.38C964,26 962.42,29.77 960.48,33.75C957.85,39.19 956.47,41 954.95,41.00C953.84,41 952.68,40.32 952.36,39.49Z"
      fill-rule="evenodd"
    />
  {/if}
</svg>

<style>
  .brand-logo {
    overflow: visible;
  }

  .emphasis {
    fill: #38bdf8;
  }

  .brand-logo[data-season='christmas'] {
    color: #a0ddf7;
  }

  :global(:root[data-theme='light']) .emphasis {
    fill: #007dba;
  }

  :global(:root[data-theme='light']) .brand-logo[data-season='christmas'] {
    color: #4284ad;
  }

  @media (hover: hover) and (prefers-reduced-motion: no-preference) {
    .decoration {
      animation: drift 3.6s ease-in-out infinite paused;
    }

    .decoration:nth-of-type(even) {
      animation-direction: reverse;
    }

    .decoration:nth-of-type(n + 3) {
      animation-duration: 4.8s;
    }

    .brand-logo:hover .decoration {
      animation-play-state: running;
    }
  }

  @keyframes drift {
    0%, 100% { transform: translate(0, 0); }
    35% { transform: translate(7px, -16px); }
    70% { transform: translate(-6px, -8px); }
  }
</style>
