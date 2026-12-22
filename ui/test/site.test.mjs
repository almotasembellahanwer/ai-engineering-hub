import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isTrustedSignInHost, maskSecrets, parseArguments, parseEnvFile, siteSettings } from '../../agents/skills/testing/verify-fix/scripts/site.mjs';

const argumentsFor = (env, site = 'admin') => ['--env', env, '--site', site, '--steps', 's.mjs', '--state', 'x', '--env-file', 'e'];

test('the environments file keeps values that contain an equals sign', () => {
  assert.equal(parseEnvFile('DEV_ADMIN_PASSWORD=a=b\r\n').DEV_ADMIN_PASSWORD, 'a=b');
});

test('only Dev and STG sites can be tested', () => {
  assert.equal(parseArguments(argumentsFor('dev')).env, 'DEV');
  assert.throws(() => parseArguments(argumentsFor('prod')), /--env must be/);
  assert.throws(() => parseArguments(argumentsFor('dev', 'portainer')), /--site must be/);
});

test('a missing argument is named', () => {
  assert.throws(() => parseArguments(['--env', 'dev']), /Missing --site/);
});

test('a missing credential is named without its value', () => {
  assert.throws(() => siteSettings({ DEV_ADMIN_URL: 'u', DEV_ADMIN_USER: 'n' }, 'DEV', 'ADMIN'), /DEV_ADMIN_PASSWORD is missing/);
});

test('output never carries the password', () => {
  assert.equal(maskSecrets('a s3cret b s3cret', ['s3cret']), 'a *** b ***');
});

test('sign-in is limited to the parent domain of the site', () => {
  assert.equal(isTrustedSignInHost('sts-identity.example.net', 'https://dash.example.net/login'), true);
  assert.equal(isTrustedSignInHost('example.net.evil.com', 'https://dash.example.net/login'), false);
  assert.equal(isTrustedSignInHost('notexample.net', 'https://dash.example.net/login'), false);
});
