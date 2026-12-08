// Captures the docs screenshots in public/images/docs from a local umami instance.
//
// umami must run against a Postgres database seeded with `pnpm db:seed:docs`, with no
// CLICKHOUSE_URL or REDIS_URL, and with TWO_FACTOR_ENCRYPTION_KEY set (any 64 hex characters)
// so the two-factor settings render. The clock below matches that seed's --end-date.
//
//   UMAMI_URL=http://localhost:3000 pnpm screenshots            # every automated shot
//   UMAMI_URL=http://localhost:3000 pnpm screenshots funnel-add # only the named shots
//   pnpm screenshots --list                                     # what is automated or manual
//   SCREENSHOTS_DIR=/tmp/shots pnpm screenshots                 # write somewhere else to review first

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pixelmatch from 'pixelmatch';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { shots } from './shots.mjs';

const BASE_URL = process.env.UMAMI_URL || 'http://localhost:3000';
const USERNAME = process.env.UMAMI_USERNAME || 'admin';
const PASSWORD = process.env.UMAMI_PASSWORD || 'umami';
const OUT_DIR = process.env.SCREENSHOTS_DIR || 'public/images/docs';
const DEBUG_DIR = path.join(os.tmpdir(), 'umami-docs-screenshots');

// Every shot uses the same window and scale, so text is the same size in every image.
// At 1600px the content area beside the sidebar is about 1344px wide.
const VIEWPORT = { width: 1600, height: 1000 };
const SCALE = 1;
const MAX_HEIGHT = 8000;
// Space kept below the last content of a page shot.
const BOTTOM_PADDING = 48;
// The last moment of the seed's --end-date, so no seeded visit lies in the future.
const NOW = '2026-11-30T23:59:59Z';
const DATE_RANGE = '30day';

// Below this share of changed pixels an image counts as unchanged and is not rewritten.
const CHANGED_PIXELS = 0.001;
const HIDE_CSS = 'nextjs-portal { display: none !important; }';

const args = process.argv.slice(2);

if (args.includes('--list')) {
  for (const shot of shots) {
    console.log(
      `${shot.manual ? 'manual   ' : 'automated'}  ${shot.name}${shot.manual ? `  (${shot.manual})` : ''}`,
    );
  }
  process.exit(0);
}

const unknown = args.filter(name => !shots.some(shot => shot.name === name));
if (unknown.length) {
  console.error(`Unknown screenshots: ${unknown.join(', ')}`);
  process.exit(1);
}

const selected = shots.filter(shot => !args.length || args.includes(shot.name));
const results = { updated: [], unchanged: [], manual: [], failed: [] };

const browser = await chromium.launch();
const contextOptions = {
  viewport: VIEWPORT,
  deviceScaleFactor: SCALE,
  colorScheme: 'light',
  reducedMotion: 'reduce',
  locale: 'en-US',
  timezoneId: 'UTC',
};
const context = await browser.newContext(contextOptions);
const loggedOutContext = await browser.newContext(contextOptions);

try {
  const token = await login(context);
  const ids = await resolveIds(context, token);

  await context.addInitScript(
    ([auth, dateRange]) => {
      localStorage.setItem('umami.auth', JSON.stringify(auth));
      localStorage.setItem('umami.theme', JSON.stringify('light'));
      localStorage.setItem('umami.date-range', JSON.stringify(dateRange));
      // Lists open as tables. The app keeps one table or card choice for every list, so a shot
      // that switches to cards would otherwise carry over into later shots.
      localStorage.setItem('umami.datagrid.displayMode', JSON.stringify('table'));
      // Seeded, so values the app makes up in the browser, like a new link's slug, repeat.
      let seed = 1;
      const random = () => {
        seed = (seed + 0x6d2b79f5) >>> 0;
        let t = seed;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      Math.random = random;
      crypto.getRandomValues = array => {
        const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
        for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(random() * 256);
        return array;
      };
    },
    [token, DATE_RANGE],
  );
  await context.clock.setFixedTime(new Date(NOW));
  await loggedOutContext.clock.setFixedTime(new Date(NOW));

  for (const shot of selected) {
    if (shot.manual) {
      results.manual.push(shot.name);
      continue;
    }

    const page = await (shot.loggedOut ? loggedOutContext : context).newPage();
    page.setDefaultTimeout(10000);
    try {
      if (shot.width || shot.height) {
        await page.setViewportSize({
          width: shot.width ?? VIEWPORT.width,
          height: shot.height ?? VIEWPORT.height,
        });
      }
      await page.goto(BASE_URL + fill(shot.path, ids));
      await settle(page);
      if (shot.setup) {
        await shot.setup(page, ids);
        await settle(page);
      }
      const status = save(shot.name, await capture(page, shot));
      results[status].push(shot.name);
      console.log(`${status.padEnd(9)}  ${shot.name}`);
    } catch (e) {
      fs.mkdirSync(DEBUG_DIR, { recursive: true });
      const debug = path.join(DEBUG_DIR, `${shot.name}.png`);
      await page.screenshot({ path: debug }).catch(() => {});
      results.failed.push(shot.name);
      console.log(
        `failed     ${shot.name}: ${e.message.split('\n')[0]}\n           page at failure: ${debug}`,
      );
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}

console.log(
  `\n${results.updated.length} updated, ${results.unchanged.length} unchanged, ` +
    `${results.failed.length} failed, ${results.manual.length} manual`,
);
if (results.manual.length) console.log(`Manual: ${results.manual.join(', ')}`);
if (results.failed.length) {
  console.log(`Failed: ${results.failed.join(', ')}`);
  process.exit(1);
}

async function login(context) {
  const res = await context.request.post(`${BASE_URL}/api/auth/login`, {
    data: { username: USERNAME, password: PASSWORD },
  });
  if (!res.ok()) {
    throw new Error(
      `Login to ${BASE_URL} as ${USERNAME} failed (${res.status()}). ` +
        'Is umami running on a database seeded with `pnpm db:seed:docs`?',
    );
  }
  return (await res.json()).token;
}

// Ids of the seeded items the shots link to, looked up by their fixed names.
async function resolveIds(context, token) {
  const get = async url => {
    const res = await context.request.get(`${BASE_URL}/api${url}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await res.json();
    return body.data ?? body;
  };
  const find = (items, name) => {
    const item = items.find(i => i.name === name);
    if (!item)
      throw new Error(`Seeded item "${name}" not found. Run \`pnpm db:seed:docs\` in umami.`);
    return item.id;
  };
  const websites = await get('/websites');
  return {
    saas: find(websites, 'Demo SaaS'),
    blog: find(websites, 'Demo Blog'),
    link: find(await get('/links'), 'Newsletter'),
    pixel: find(await get('/pixels'), 'Welcome email'),
    board: find(await get('/boards'), 'Demo SaaS overview'),
    team: find(await get('/teams'), 'Marketing'),
  };
}

function fill(template, ids) {
  return template.replace(/\{(\w+)\}/g, (_, key) => {
    if (!ids[key]) throw new Error(`Unknown id {${key}} in ${template}`);
    return ids[key];
  });
}

async function settle(page) {
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  // Wait out loading placeholders. Some sections only start loading once others finish, so
  // the page has to stay free of them across two checks a second apart.
  const loading = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-slot="skeleton"], .animate-pulse')].some(
        el => el.getClientRects().length > 0,
      ),
    );
  for (let clear = 0, tries = 0; clear < 2 && tries < 30; tries++) {
    clear = (await loading()) ? 0 : clear + 1;
    await page.waitForTimeout(clear ? 1000 : 500);
  }
}

async function capture(page, shot) {
  const options = { animations: 'disabled', caret: 'hide', style: HIDE_CSS };
  const target = shot.target ?? 'page';

  if (target === 'page') {
    const pane = await fitContent(page);
    if (!pane) return page.screenshot({ ...options, fullPage: true });
    return page.screenshot({ ...options, clip: await contentClip(pane) });
  }
  if (target === 'window') {
    // The window from its top-left corner, sidebar included, cut below the content.
    const pane = await fitContent(page);
    const { width, height } = page.viewportSize();
    const bottom = pane ? Math.ceil(await contentBottom(pane)) + BOTTOM_PADDING : height;
    return page.screenshot({
      ...options,
      clip: { x: 0, y: 0, width, height: Math.min(height, bottom) },
    });
  }
  if (target === 'viewport') {
    return page.screenshot(options);
  }
  const located = await target(page);
  if (Array.isArray(located)) {
    return page.screenshot({ ...options, clip: await around(page, located, shot.padding) });
  }
  await located.waitFor({ state: 'visible' });
  // A dialog can be taller than what it holds, so stop below its content.
  const clip = await insideCorners(located);
  const bottom = await contentBottom(located);
  clip.height = Math.min(clip.height, Math.ceil(bottom - clip.y) + BOTTOM_PADDING);
  return page.screenshot({ ...options, clip });
}

// The content area down to its last content plus some space, so a short page doesn't end in
// a tall empty band.
async function contentClip(pane) {
  const { x, y, width, height } = await pane.boundingBox();
  const bottom = await contentBottom(pane);
  return { x, y, width, height: Math.min(height, Math.ceil(bottom - y) + BOTTOM_PADDING) };
}

// The lowest point of what an element shows: text, images and inputs, and bordered or filled
// boxes such as cards, leaving out boxes that only stretch to fill the element.
function contentBottom(locator) {
  return locator.evaluate(el => {
    const area = el.getBoundingClientRect();
    let last = area.top;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      let rect;
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.textContent.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        rect = range.getBoundingClientRect();
      } else {
        const style = getComputedStyle(node);
        if (style.visibility === 'hidden' || style.display === 'none') continue;
        const replaced = /^(IMG|SVG|CANVAS|INPUT|TEXTAREA|SELECT|svg)$/.test(node.tagName);
        const boxed =
          parseFloat(style.borderBottomWidth) > 0 || style.backgroundColor !== 'rgba(0, 0, 0, 0)';
        if (!replaced && !boxed) continue;
        rect = node.getBoundingClientRect();
        if (!replaced && rect.height > area.height * 0.9) continue;
      }
      if (rect.width && rect.height) last = Math.max(last, rect.bottom);
    }
    return last;
  });
}

// An element's box, moved in past its rounded corners and border, so a dialog or card fills
// the image edge to edge without the page showing in its corners.
async function insideCorners(locator) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  const { radius, border } = await locator.evaluate(el => {
    const style = getComputedStyle(el);
    return {
      radius: parseFloat(style.borderTopLeftRadius) || 0,
      border: parseFloat(style.borderTopWidth) || 0,
    };
  });
  // A corner's curve stays outside a square inset by this much on both sides.
  const inset = radius ? Math.ceil(radius * (1 - Math.SQRT1_2) + border) + 2 : 0;
  return {
    x: box.x + inset,
    y: box.y + inset,
    width: box.width - 2 * inset,
    height: box.height - 2 * inset,
  };
}

// The app scrolls inside the content area, not the window, so grow the window until the
// content area holds the whole page, then capture just that area.
async function fitContent(page) {
  const found = await page.evaluate(() => {
    for (const el of document.querySelectorAll('[data-shot-pane]'))
      el.removeAttribute('data-shot-pane');
    const panes = [...document.querySelectorAll('body *')].filter(
      el =>
        /(auto|scroll)/.test(getComputedStyle(el).overflowY) &&
        el.clientWidth > window.innerWidth / 2 &&
        el.clientHeight > window.innerHeight / 2,
    );
    const pane = panes.sort((a, b) => b.clientWidth - a.clientWidth)[0];
    pane?.setAttribute('data-shot-pane', '');
    return !!pane;
  });
  if (!found) return null;

  const pane = page.locator('[data-shot-pane]');
  for (let i = 0; i < 3; i++) {
    const { scrollHeight, clientHeight } = await pane.evaluate(el => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    if (scrollHeight <= clientHeight + 1) break;
    const { width, height } = page.viewportSize();
    await page.setViewportSize({
      width,
      height: Math.min(MAX_HEIGHT, height + scrollHeight - clientHeight),
    });
    await page.waitForTimeout(600);
  }
  return pane;
}

// One clip around several elements, such as a button and the menu it opened. Padding is one
// number for every side, or { top, right, bottom, left }.
async function around(page, locators, padding = 12) {
  const pad =
    typeof padding === 'number'
      ? { top: padding, right: padding, bottom: padding, left: padding }
      : padding;
  // The crop is measured in the window, so bring the area into view first,
  // scrolling as little as possible and keeping it clear of the sticky header.
  for (const locator of [...locators].reverse()) {
    await locator.waitFor({ state: 'visible' });
    await locator.evaluate(el => {
      el.style.scrollMarginTop = '100px';
      el.style.scrollMarginBottom = '24px';
      el.scrollIntoView({ block: 'nearest' });
    });
  }
  const boxes = [];
  for (const locator of locators) {
    boxes.push(await locator.boundingBox());
  }
  const { width, height } = page.viewportSize();
  const x = Math.max(0, Math.min(...boxes.map(b => b.x)) - pad.left);
  const y = Math.max(0, Math.min(...boxes.map(b => b.y)) - pad.top);
  const right = Math.min(width, Math.max(...boxes.map(b => b.x + b.width)) + pad.right);
  const bottom = Math.min(height, Math.max(...boxes.map(b => b.y + b.height)) + pad.bottom);
  return { x, y, width: right - x, height: bottom - y };
}

function save(name, buffer) {
  const file = path.join(OUT_DIR, `${name}.png`);
  if (fs.existsSync(file)) {
    const before = PNG.sync.read(fs.readFileSync(file));
    const after = PNG.sync.read(buffer);
    if (before.width === after.width && before.height === after.height) {
      const changed = pixelmatch(before.data, after.data, null, after.width, after.height, {
        threshold: 0.1,
      });
      if (changed <= after.width * after.height * CHANGED_PIXELS) return 'unchanged';
    }
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(file, buffer);
  return 'updated';
}
