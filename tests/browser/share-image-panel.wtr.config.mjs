import { defaultReporter, summaryReporter } from '@web/test-runner';
import { playwrightLauncher } from '@web/test-runner-playwright';
import { chromeOptions } from '../../scripts/chrome-for-testing/browser-runtime.cjs';

// The SEO sheet's card preview in Chromium (the box installs only Chrome for Testing), in a dark colour scheme so the light
// measuring frame has something to resist. Run:
// npx web-test-runner --config tests/browser/share-image-panel.wtr.config.mjs
const dark = ({ browser }) => browser.newContext({ colorScheme: 'dark' });

export default {
  nodeResolve: true,
  files: 'tests/browser/share-image-panel.test.js',
  browsers: [
    playwrightLauncher({ product: 'chromium', launchOptions: chromeOptions({ args: ['--mute-audio'] }), createBrowserContext: dark }),
  ],
  reporters: [summaryReporter(), defaultReporter()],
};
