/**
 * UI smoke test.
 *
 * Drives the exported web build in a real browser and asserts on *behaviour*:
 * the hold-to-fire SOS, acknowledgements arriving, exactly one system message
 * reaching chat, sharing surviving a round trip through the store, and the
 * offline queue filling and draining.
 *
 * Web is a harness here, not a shipping target. It is the only way to exercise
 * these screens without a device, and it catches a class of bug that typecheck
 * and bundling both miss — layout collapses, bad SVG geometry, hydration
 * mismatches, state that never reaches the store.
 *
 *   npm run test:ui
 *
 * Browsers come from Playwright's usual location; set PW_CHROMIUM to override
 * (the Expo container keeps them under PLAYWRIGHT_BROWSERS_PATH).
 */
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const BASE = process.env.BASE_URL ?? 'http://localhost:4599';
const SHOTS = join(dirname(fileURLToPath(import.meta.url)), 'screenshots');
mkdirSync(SHOTS, { recursive: true });

const launch = {};
if (process.env.PW_CHROMIUM) launch.executablePath = process.env.PW_CHROMIUM;

const browser = await chromium.launch(launch);
const ctx = await browser.newContext({ viewport: { width: 414, height: 896 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();

const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});

const body = () => page.evaluate(() => document.body.innerText);
const shot = (n) => page.screenshot({ path: join(SHOTS, `${n}.png`) });
const step = (m) => console.log(`  ..  ${m}`);

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${detail ? ` — ${detail}` : ''}`);
};

// --- SOS: releasing early must not fire -------------------------------------
// This is the property that matters most on the screen. A tap-to-fire SOS sends
// a party back down a hill for nothing.
step('open Alerts');
await page.goto(`${BASE}/alerts`, { waitUntil: 'networkidle' });
await page.waitForTimeout(1200);

const sos = page.getByRole('button', { name: 'Hold to raise an SOS' });
const box = await sos.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

step('press and release after 800ms');
await page.mouse.down();
await page.waitForTimeout(800);
await page.mouse.up();
await page.waitForTimeout(500);

let text = await body();
check('a short press does not raise an SOS', !text.includes('Your SOS is live'));
check('the button is still armed afterwards', text.includes('Hold for 2 seconds'));

// --- SOS: a full hold fires --------------------------------------------------
step('press and hold past 2s');
await page.mouse.down();
await page.waitForTimeout(2500);
await page.mouse.up();
await page.waitForTimeout(600);

text = await body();
check('a full hold raises an SOS', text.includes('Your SOS is live'));
check('it starts unacknowledged', text.includes('Waiting for the party to acknowledge'));
await shot('sos-active');

// --- acknowledgements arrive over time ---------------------------------------
step('wait for the party to acknowledge');
await page.waitForTimeout(7000);
text = await body();
const ack = text.match(/(\d+) of (\d+) acknowledged/);
check('acknowledgements arrive', ack != null && Number(ack[1]) > 0, ack?.[0] ?? 'none seen');
check('no longer shows the waiting state', !text.includes('Waiting for the party to acknowledge'));
await shot('sos-acknowledged');

// --- exactly one system message reaches chat ---------------------------------
// Tab navigation, not page.goto: a reload rebuilds the module-level store and
// throws away the SOS we just raised.
step('open Chat');
await page.getByRole('tab', { name: 'Chat' }).click();
await page.waitForTimeout(1500);
text = await body();
const systemMessages = (text.match(/triggered an SOS/g) ?? []).length;
check(
  'an SOS posts exactly one system message',
  systemMessages === 1,
  `${systemMessages} found — more than one is the per-client duplication bug`
);
await shot('chat-sos');

// --- sharing survives a round trip through the store -------------------------
step('open Profile and pause sharing');
await page.getByRole('tab', { name: 'Profile' }).click();
await page.waitForTimeout(1200);

// React Native Web puts the real <input role="switch"> under the styled track,
// so an ordinary click is blocked by an overlay.
const share = page.getByRole('switch').first();
// React Native Web drives the native `checked` property rather than
// aria-checked, so isChecked() is what reads the real state.
check('sharing starts on', await share.isChecked());
await share.dispatchEvent('click');
await page.waitForTimeout(600);
check('pausing flips the control', !(await share.isChecked()));

step('leave and return to Profile');
await page.getByRole('tab', { name: 'Map' }).click();
await page.waitForTimeout(800);
await page.getByRole('tab', { name: 'Profile' }).click();
await page.waitForTimeout(800);
check(
  'the pause reached the store, not just the component',
  !(await page.getByRole('switch').first().isChecked())
);

// Resume: a paused member stops producing fixes, so leaving it off would mean
// nothing ever queues and the offline check below would pass for the wrong reason.
await page.getByRole('switch').first().dispatchEvent('click');
await page.waitForTimeout(600);

// --- the offline queue fills and drains --------------------------------------
step('open Map and drop signal');
await page.getByRole('tab', { name: 'Map' }).click();
await page.waitForTimeout(900);
check('starts synced', (await body()).includes('Synced — everything sent'));

await page.getByRole('button', { name: 'Simulate signal loss' }).click();
await page.waitForTimeout(6500);
text = await body();
const queued = text.match(/Offline · (\d+) positions? waiting to send/);
check(
  'queued positions are surfaced, never silent',
  queued != null && Number(queued[1]) > 0,
  queued?.[0] ?? 'none seen'
);
await shot('map-offline');

step('restore signal');
await page.getByRole('button', { name: 'Restore signal' }).click();
await page.waitForTimeout(1200);
check('the queue drains on reconnect', (await body()).includes('Synced — everything sent'));

check('no console or page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

await browser.close();
console.log(failed === 0 ? '\nAll UI checks passed.' : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
