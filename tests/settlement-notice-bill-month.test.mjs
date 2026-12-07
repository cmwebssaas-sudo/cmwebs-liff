import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = (name) => readFileSync(new URL('../' + name, import.meta.url), 'utf8');

function extract(text, name) {
  const start = text.indexOf('function ' + name + '(');
  assert.ok(start >= 0, name + ' must exist');
  let depth = 0;
  for (let i = text.indexOf('{', start); i < text.length; i++) {
    if (text[i] === '{') depth++;
    if (text[i] === '}') depth--;
    if (!depth) return text.slice(start, i + 1);
  }
  throw new Error('unterminated ' + name);
}

const manual = read('apps-script/V2_MANUAL_SETTLEMENT.js');
const report = read('apps-script/V2_PAYMENT_SETTLEMENT.js');
const context = vm.createContext({
  // Apps Script formats in the script time zone; Taipei has no DST, so +8h is exact.
  Utilities: {
    formatDate: (date) => {
      const local = new Date(date.getTime() + 8 * 3600 * 1000);
      return local.getUTCFullYear() + '-' + String(local.getUTCMonth() + 1).padStart(2, '0');
    }
  }
});
vm.runInContext([
  extract(manual, 'manualSettlementText_'),
  extract(manual, 'manualSettlementNormalizeBillMonth_'),
  extract(manual, 'manualSettlementFormatDate_'),
  extract(manual, 'manualSettlementPaymentMethodText_'),
  extract(manual, 'manualSettlementBuildTenantNotice_'),
  extract(report, 'buildSettlementSuccessNotice_')
].join('\n'), context);

// Sheets returns a bill_month cell typed as a date as a Date object (601, 12/7).
const decemberCell = new Date('2026-11-30T16:00:00.000Z');
const data = { tenant_name: '謝易玲', room_name: '601', bill_month: decemberCell, amount: 19736, payment_date: '2026-12-07', reported_last5: '37532', payment_id: 'PAY-1' };

test('bank and payment-report confirmation shows the bill month as yyyy-MM', () => {
  const text = context.buildSettlementSuccessNotice_(data);
  assert.match(text, /帳單月份：2026-12\n/);
  assert.doesNotMatch(text, /GMT|Standard Time/);
});

test('manual settlement confirmation shows the bill month as yyyy-MM', () => {
  const text = context.manualSettlementBuildTenantNotice_(data);
  assert.match(text, /帳單月份：2026-12\n/);
  assert.doesNotMatch(text, /GMT|Standard Time/);
});

test('a text month is kept and a missing month shows a dash', () => {
  assert.match(context.buildSettlementSuccessNotice_({ ...data, bill_month: '2026-12' }), /帳單月份：2026-12\n/);
  assert.match(context.buildSettlementSuccessNotice_({ ...data, bill_month: '' }), /帳單月份：-\n/);
});
