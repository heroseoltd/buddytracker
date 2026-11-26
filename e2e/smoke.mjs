/**
 * UI smoke test.
 *
 * Drives the exported web build in a real browser and asserts on *behaviour*,
 * not rendering: the hold-to-fire SOS, acknowledgements arriving, exactly one
 * system message reaching chat, and sharing surviving a round trip through the
 * store.
 *
 * Web is a harness here, not a shipping target. It is the only way to exercise
 * these screens without a device, and it catches a class of bug that typecheck
 * and bundling both miss — layout collapses, bad SVG geometry, hydration
 * mismatches, state that never reaches the store.
 *
 *   npm run test:ui
 *
 * Runs in demo mode: with no EXPO_PUBLIC_SUPABASE_* keys the app loads the
 * Scafell fixture party, so this needs no project and no network.
 *
 * NOT covered yet: the offline write queue. Its control lives in the map tools
 * menu, which used to be React Native's Alert.alert and so was not clickable on
 * web. Menus are in-app sheets now (lib/dialog), and this test opens that one,
 * so a queue check can be added here.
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

// --- start the fixture trip --------------------------------------------------
step('start a trip from onboarding');
await page.goto(`${BASE}/onboarding`, { waitUntil: 'networkidle' });
await page.waitForTimeout(1800);
await page.getByRole('button', { name: 'Start a trip' }).click();
await page.waitForTimeout(800);
// First trip in a fresh browser: the app asks who you are before naming the trip.
const nameField = page.getByPlaceholder('Your name');
if ((await nameField.count()) > 0) {
  await nameField.fill('Tester');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.waitForTimeout(800);
}
await page.getByRole('button', { name: 'Start trip', exact: true }).click();
await page.waitForTimeout(3500);

check('starting a trip opens the map', page.url().endsWith('/map'));
let text = await body();
check('the fixture party is on the map', !text.includes('Not on a trip'));
await shot('map');

// --- menus list every option ---------------------------------------------------
// Menus used to be Alert.alert, which Android cut to three buttons and web did
// not draw at all. They are in-app sheets now, so this can be checked here.
step('open the map tools sheet');
await page.getByRole('button', { name: 'Map tools' }).click();
await page.waitForTimeout(900);
text = await body();
check(
  'map tools lists every option',
  ['Follow a route', 'Plan a route', 'My position and grid reference', 'Map layers'].every((t) =>
    text.includes(t)
  )
);
await shot('map-tools');
await page.getByRole('button', { name: 'Cancel', exact: true }).click();
await page.waitForTimeout(600);

// --- SOS: releasing early must not fire --------------------------------------
// The property that matters most in the app. A tap-to-fire SOS sends a party
// back down a hill for nothing.
const sos = page.getByRole('button', { name: 'Hold to raise an SOS' });
const box = await sos.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

step('press and release after 800ms');
await page.mouse.down();
await page.waitForTimeout(800);
await page.mouse.up();
await page.waitForTimeout(600);

await page.getByRole('tab', { name: 'Profile' }).click();
await page.waitForTimeout(1500);
text = await body();
check(
  'a short press does not raise an SOS',
  !text.includes('Your SOS is live') && !text.includes('SOS not sent yet')
);

// --- SOS: a full hold fires ---------------------------------------------------
step('press and hold past 2s');
await page.getByRole('tab', { name: 'Map' }).click();
await page.waitForTimeout(1200);
const box2 = await page.getByRole('button', { name: 'Hold to raise an SOS' }).boundingBox();
await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
await page.mouse.down();
await page.waitForTimeout(2500);
await page.mouse.up();
await page.waitForTimeout(800);

step('check the alerts panel on Profile');
await page.getByRole('tab', { name: 'Profile' }).click();
await page.waitForTimeout(1500);
text = await body();
// 'SOS not sent yet' is the honest pre-delivery state the outbox shows before
// the server has the row; either counts as raised.
check(
  'a full hold raises an SOS',
  text.includes('Your SOS is live') || text.includes('SOS not sent yet'),
  text.includes('SOS not sent yet') ? 'shown as not-yet-delivered' : 'shown as live'
);
await shot('sos-active');

// --- acknowledgements arrive over time ----------------------------------------
step('wait for the party to acknowledge');
await page.waitForTimeout(9000);
text = await body();
const ack = text.match(/(\d+) of (\d+) acknowledged/);
check('acknowledgements arrive', ack != null && Number(ack[1]) > 0, ack?.[0] ?? 'none seen');
await shot('sos-acknowledged');

// --- exactly one system message reaches chat ----------------------------------
// Tab navigation rather than a reload: reloading rebuilds the module-level
// store and throws away the SOS we just raised.
step('open Chat');
await page.getByRole('tab', { name: 'Chat' }).click();
await page.waitForTimeout(2000);
text = await body();
const systemMessages = (text.match(/triggered an SOS/g) ?? []).length;
check(
  'an SOS posts exactly one system message',
  systemMessages === 1,
  `${systemMessages} found — more than one is the per-client duplication bug`
);
await shot('chat-sos');

// --- sharing survives a round trip through the store ---------------------------
step('pause sharing on the Trip tab');
await page.getByRole('tab', { name: 'Trip' }).click();
await page.waitForTimeout(1800);

// React Native Web puts the real <input role="switch"> under the styled track,
// so an ordinary click is blocked by an overlay, and it drives the native
// `checked` property rather than aria-checked.
const share = page.getByRole('switch').first();
check('sharing starts on', await share.isChecked());
await share.dispatchEvent('click');
await page.waitForTimeout(700);
check('pausing flips the control', !(await share.isChecked()));

step('leave the tab and come back');
await page.getByRole('tab', { name: 'Map' }).click();
await page.waitForTimeout(900);
await page.getByRole('tab', { name: 'Trip' }).click();
await page.waitForTimeout(1200);
check(
  'the pause reached the store, not just the component',
  !(await page.getByRole('switch').first().isChecked())
);

await page.getByRole('switch').first().dispatchEvent('click');
await page.waitForTimeout(700);
check('sharing can be resumed', await page.getByRole('switch').first().isChecked());

check('no console or page errors', errors.length === 0, errors.slice(0, 3).join(' | '));

await browser.close();
console.log(failed === 0 ? '\nAll UI checks passed.' : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
