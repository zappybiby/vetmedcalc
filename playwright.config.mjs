import { defineConfig } from '@playwright/test';
import { layoutProfiles } from './tests/helpers/layout-profiles.mjs';

const baseURL = 'http://127.0.0.1:4173/vetmedcalc/';

export default defineConfig({
  testDir: './tests',
  workers: 2,
  use: { baseURL, browserName: 'chromium' },
  projects: Object.entries(layoutProfiles).map(([name, use]) => ({ name, use })),
  webServer: {
    command: 'node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 4173 --strictPort',
    url: baseURL,
  },
});
