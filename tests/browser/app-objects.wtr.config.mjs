import { defaultReporter, summaryReporter } from '@web/test-runner';
import { playwrightLauncher } from '@web/test-runner-playwright';
import { chromeOptions } from '../../scripts/chrome-for-testing/browser-runtime.cjs';
import { realInput } from './fixtures/real-input.mjs';

// Dragging things on a stage (src/appkit/objects/) with a real mouse in Chromium, Firefox and WebKit,
// and with a real finger in Chromium, which is the only one that takes touches from a test.
// Run: npx web-test-runner --config tests/browser/app-objects.wtr.config.mjs
export default {
  nodeResolve: true,
  concurrentBrowsers: 1,
  files: 'tests/browser/app-objects.test.js',
  plugins: [realInput],
  browsers: [
    playwrightLauncher({ product: 'chromium', launchOptions: chromeOptions({ args: ['--mute-audio'] }) }),
    playwrightLauncher({ product: 'firefox' }),
    playwrightLauncher({ product: 'webkit' }),
  ],
  testFramework: { config: { timeout: '30000' } },
  reporters: [summaryReporter(), defaultReporter()],
};
