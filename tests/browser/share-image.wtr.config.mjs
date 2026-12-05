import { defaultReporter, summaryReporter } from '@web/test-runner';
import { playwrightLauncher } from '@web/test-runner-playwright';
import { chromeOptions } from '../../scripts/chrome-for-testing/browser-runtime.cjs';

// Share image resolution and starter layout in real browsers: both need a real DOM and layout.
// Run: npx web-test-runner --config tests/browser/share-image.wtr.config.mjs
export default {
  nodeResolve: true,
  files: 'tests/browser/share-image.test.js',
  browsers: [
    playwrightLauncher({ product: 'chromium', launchOptions: chromeOptions({ args: ['--mute-audio'] }) }),
    playwrightLauncher({ product: 'firefox', launchOptions: { firefoxUserPrefs: { 'media.volume_scale': '0.0' } } }),
    playwrightLauncher({ product: 'webkit' }),
  ],
  reporters: [summaryReporter(), defaultReporter()],
};
