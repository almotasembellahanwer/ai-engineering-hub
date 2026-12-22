import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const testableEnvironments = ['DEV', 'STG'];
const testableSites = ['ADMIN', 'ECO'];
const requiredOptions = ['env', 'site', 'steps', 'state', 'envFile'];
const signInTimeoutMs = 45000;

const toOptionName = (flag) => flag.replace(/^--/, '').replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
const toFlag = (name) => `--${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;

export function parseEnvFile(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)=(.*)$/);
    if (match) values[match[1]] = match[2].trim();
  }
  return values;
}

export function parseArguments(argv) {
  const options = { slowMs: 10000, headed: false };
  for (let index = 0; index < argv.length; index += 1) {
    const name = toOptionName(argv[index]);
    if (name === 'headed') {
      options.headed = true;
    } else {
      index += 1;
      options[name] = argv[index];
    }
  }
  for (const name of requiredOptions) {
    if (!options[name]) throw new Error(`Missing ${toFlag(name)}`);
  }
  options.slowMs = Number(options.slowMs);
  options.env = options.env.toUpperCase();
  options.site = options.site.toUpperCase();
  if (!testableEnvironments.includes(options.env)) throw new Error(`--env must be one of ${testableEnvironments.join(', ')}`);
  if (!testableSites.includes(options.site)) throw new Error(`--site must be one of ${testableSites.join(', ')}`);
  return options;
}

export function siteSettings(values, env, site) {
  const prefix = `${env}_${site}`;
  const settings = { url: values[`${prefix}_URL`], user: values[`${prefix}_USER`], password: values[`${prefix}_PASSWORD`] };
  for (const [key, value] of Object.entries(settings)) {
    if (!value) throw new Error(`${prefix}_${key.toUpperCase()} is missing from the environments file`);
  }
  return settings;
}

export function maskSecrets(text, secrets) {
  return secrets.filter(Boolean).reduce((masked, secret) => masked.split(secret).join('***'), String(text));
}

export function isTrustedSignInHost(hostname, siteUrl) {
  const parentDomain = new URL(siteUrl).hostname.split('.').slice(-2).join('.');
  return hostname === parentDomain || hostname.endsWith(`.${parentDomain}`);
}

async function signInWhenAsked(page, settings) {
  const password = page.locator('input[type="password"]:visible').first();
  try {
    await password.waitFor({ timeout: 8000 });
  } catch {
    return false;
  }
  const { hostname, protocol } = new URL(page.url());
  if (protocol !== 'https:' || !isTrustedSignInHost(hostname, settings.url)) throw new Error(`Refusing to sign in on ${hostname}`);
  const user = page.locator('input[type="email"]:visible, input[type="text"]:visible, input[type="tel"]:visible, input:not([type]):visible').first();
  await user.fill(settings.user);
  await password.fill(settings.password);
  const signInButton = page.getByRole('button', { name: /^\s*(sign|log)\s*in\s*$/i }).first();
  if (await signInButton.isVisible()) await signInButton.click();
  else await password.press('Enter');
  await password.waitFor({ state: 'hidden', timeout: signInTimeoutMs }).catch(() => {
    throw new Error(`Sign-in did not leave the login screen on ${hostname}`);
  });
  return true;
}

async function run(options) {
  const { chromium } = await import('playwright-core');
  const settings = siteSettings(parseEnvFile(await readFile(options.envFile, 'utf8')), options.env, options.site);
  const log = (text) => console.log(maskSecrets(text, [settings.password]));
  const screens = path.join(options.state, 'screens');
  const profile = path.join(path.dirname(options.envFile), 'browser', `${options.env}-${options.site}`);
  await mkdir(screens, { recursive: true });
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chrome',
    headless: !options.headed,
    viewport: { width: 1280, height: 800 },
    acceptDownloads: true,
  });
  const page = context.pages()[0] ?? (await context.newPage());
  try {
    page.setDefaultTimeout(60000);
    await page.goto(settings.url, { waitUntil: 'domcontentloaded' });
    log((await signInWhenAsked(page, settings)) ? 'signed in' : 'no login screen');
    const slow = [];
    const timed = async (name, action) => {
      const startedAt = Date.now();
      const result = await action();
      const elapsed = Date.now() - startedAt;
      const isSlow = elapsed > options.slowMs;
      if (isSlow) slow.push(`${name} ${elapsed}ms`);
      log(`${name}: ${elapsed}ms${isSlow ? ' SLOW' : ''}`);
      return result;
    };
    const shot = async (name, target = page) => {
      const file = path.join(screens, `${name}.png`);
      await target.screenshot({ path: file });
      log(`screenshot ${file}`);
    };
    const { default: steps } = await import(pathToFileURL(path.resolve(options.steps)).href);
    await steps({ page, context, timed, shot, log, origin: new URL(settings.url).origin });
    log(slow.length ? `slow steps: ${slow.join(', ')}` : 'no slow steps');
    return slow.length ? 2 : 0;
  } catch (error) {
    log(`failed: ${error.message.split('\n')[0]}`);
    return 1;
  } finally {
    await context.close();
  }
}

if (process.argv[1] && path.basename(process.argv[1]) === 'site.mjs') {
  process.exitCode = await run(parseArguments(process.argv.slice(2)));
}
