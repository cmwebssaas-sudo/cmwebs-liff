import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const BASE = 'https://cmwebssaas-sudo.github.io/cmwebs-liff/';

function redirectFor(href) {
  const window = { location: { href }, sessionStorage: null };
  vm.runInNewContext(read('liff-config.js'), { window, URL, URLSearchParams });
  return new URL(window.CMWebsLiffConfig.tenantLoginRedirectUri());
}

test('tenant pages return through tenant-bind.html, the LIFF endpoint LINE accepts', () => {
  const url = redirectFor(`${BASE}tenant-bills.html?bill_id=B0000102&v=x`);
  assert.equal(url.origin + url.pathname, `${BASE}tenant-bind.html`);
  assert.equal(url.searchParams.get('next'), 'tenant-bills.html?bill_id=B0000102');
});

test('test mode stays on for both the entry page and the target', () => {
  const url = redirectFor(`${BASE}tenant-message.html?test=1`);
  assert.equal(url.searchParams.get('test'), '1');
  assert.equal(url.searchParams.get('next'), 'tenant-message.html?test=1');
});

test('a contract invite returns as a top-level invite_id, which tenant-bind routes before binding', () => {
  const url = redirectFor(`${BASE}tenant-contract.html?invite_id=0b0f1c2d-1111-2222-3333-444455556666`);
  assert.equal(url.pathname.endsWith('/tenant-bind.html'), true);
  assert.equal(url.searchParams.get('invite_id'), '0b0f1c2d-1111-2222-3333-444455556666');
  assert.equal(url.searchParams.has('next'), false);
});

test('no tenant page except the endpoint sends its own URL to LINE Login', () => {
  const pages = readdirSync(new URL('..', import.meta.url)).filter((f) => /^tenant-.*\.html$/.test(f) && f !== 'tenant-bind.html');
  for (const page of pages) {
    assert.doesNotMatch(read(page), /redirectUri\s*:\s*location\.href/, `${page} must not use a non-endpoint redirect URI`);
  }
});
