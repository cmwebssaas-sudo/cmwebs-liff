import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(
  new URL('../apps-script/V2_ANNOUNCEMENT_MANAGEMENT.js', import.meta.url),
  'utf8'
);
const context = {};
vm.createContext(context);
vm.runInContext(source, context);
const isCurrent = (contract) => context.announcementContractIsCurrent_(contract);

test('租約到期未續約但仍為 active 的房客照樣收到公告', () => {
  assert.equal(isCurrent({ contract_status: 'active', start_date: '2025-12-02', end_date: '2026-01-01' }), true);
});

test('已續約、已退租或尚未開始的租約不列入公告對象', () => {
  assert.equal(isCurrent({ contract_status: 'renewed', start_date: '2023-10-01', end_date: '2026-01-01' }), false);
  assert.equal(isCurrent({ contract_status: 'terminated', start_date: '2025-09-06', end_date: '2099-09-05' }), false);
  assert.equal(isCurrent({ contract_status: 'active', start_date: '2099-01-01', end_date: '2100-01-01' }), false);
});

test('租期內的有效租約照常列入', () => {
  assert.equal(isCurrent({ contract_status: 'active', start_date: '2025-01-01', end_date: '2099-01-01' }), true);
});

test('公告發送逾時不自動重送，避免房客收到重複公告', () => {
  const html = fs.readFileSync(
    new URL('../landlord-announcements.html', import.meta.url),
    'utf8'
  );
  const start = html.indexOf('function jsonpRequest(');
  const body = html.slice(start, html.indexOf('function cleanup()', start));
  assert.match(body, /action ===\s*'landlord_announcements_init' &&\s*Number\(/);
});
