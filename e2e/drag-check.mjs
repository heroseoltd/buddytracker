/**
 * One-off check that a planner stop can be dragged (web map). Not part of the
 * smoke test: it needs the network for map tiles and routing.
 */
import { chromium } from 'playwright';

const BASE = process.env.BASE_URL ?? 'http://localhost:4599';
const launch = {};
if (process.env.PW_CHROMIUM) launch.executablePath = process.env.PW_CHROMIUM;

const browser = await chromium.launch(launch);
const ctx = await browser.newContext({ viewport: { width: 414, height: 896 } });
// A stand-in position (Ambleside) so the planner opens zoomed in on real paths.
await ctx.addInitScript(() => {
  localStorage.setItem(
    'bt.lastKnownFix',
    JSON.stringify({ lat: 54.4287, lng: -2.9613, altitude: 60, accuracy: 8, heading: null, recordedAt: Date.now() })
  );
});
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

const distance = async () => {
  const text = await page.evaluate(() => document.body.innerText);
  const m = text.match(/([\d.]+ (?:km|m))\s*\n\s*Distance/);
  return m ? m[1] : null;
};
const stops = () => page.locator('button[aria-label^="Stop "], button[aria-label^="Selected stop "]').count();

let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}${detail ? ` — ${detail}` : ''}`);
};

await page.goto(`${BASE}/plan`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(11000);

await page.mouse.click(150, 380);
await page.waitForTimeout(2500);
await page.mouse.click(290, 300);
await page.waitForTimeout(6000);

const before = await distance();
check('two taps make a route with two numbered stops', (await stops()) === 2 && before != null, `distance ${before}`);

const pin = await page.locator('button[aria-label="Stop 2"]').boundingBox();
const x = pin.x + pin.width / 2;
const y = pin.y + pin.height / 2;
await page.mouse.move(x, y);
await page.mouse.down();
for (let i = 1; i <= 12; i++) {
  await page.mouse.move(x + i * 7, y - i * 9);
  await page.waitForTimeout(30);
}
await page.mouse.up();
await page.waitForTimeout(6000);

const after = await distance();
const moved = await page.locator('button[aria-label="Stop 2"]').boundingBox();
check('dragging a stop moves it', moved != null && Math.hypot(moved.x - pin.x, moved.y - pin.y) > 40, `pin moved ${moved ? Math.round(Math.hypot(moved.x - pin.x, moved.y - pin.y)) : 0}px`);
check('the route is redrawn to the new place', after != null && after !== before, `${before} → ${after}`);
check('dragging does not add or select a stop', (await stops()) === 2 && (await page.locator('button[aria-label^="Selected stop "]').count()) === 0);
check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));

if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
await browser.close();
process.exit(failed === 0 ? 0 : 1);
