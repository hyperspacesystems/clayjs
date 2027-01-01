import { defaultReporter, summaryReporter } from '@web/test-runner';
import { playwrightLauncher } from '@web/test-runner-playwright';
import { chromeOptions } from '../../scripts/chrome-for-testing/browser-runtime.cjs';
import { pictures } from './fixtures/pictures.mjs';

// A page on clay.appKit.mount() alone, in Chromium, Firefox and WebKit.
// Run: npx web-test-runner --config tests/browser/app-kit.wtr.config.mjs
export default {
  nodeResolve: true,
  concurrentBrowsers: 1,
  files: 'tests/browser/app-kit.test.js',
  plugins: [pictures],
  browsers: [
    playwrightLauncher({ product: 'chromium', launchOptions: chromeOptions({ args: ['--mute-audio'] }) }),
    playwrightLauncher({ product: 'firefox' }),
    playwrightLauncher({ product: 'webkit' }),
  ],
  testFramework: { config: { timeout: '30000' } },
  reporters: [summaryReporter(), defaultReporter()],
};
