import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const archiveSource = read('apps-script/V2_TEST_BILL_ARCHIVE.js');

function harness({ bills, rooms, cancellation }) {
  const calls = { cancel: [], audit: [] };
  const access = {
    success: true,
    workspace: { workspace_id: 'W000001' },
    membership: { role: 'owner' }
  };
  const context = {
    String,
    Number,
    Math,
    Object,
    calls,
    workspaceResult_: (success, code, message, data) => ({ success, code, message, data }),
    workspaceLandlordResolveAccess_: () => access,
    runtimeSpreadsheet_: () => ({ getSheetByName: (name) => name }),
    billingGetWorkspaceRows_: (sheet) => (sheet === 'V2_rooms' ? rooms : bills),
    v2CanonicalBillIsVoided_: (bill) => ['cancelled', 'voided'].includes(String(bill.bill_status)),
    v2CanonicalBillMonthKey_: (value) => String(value).slice(0, 7),
    cancelV2BillForAccess_: (...args) => {
      calls.cancel.push(args);
      return cancellation || { success: true, code: 'CANCELLED', message: 'ok', data: {} };
    },
    workspaceRecordOperationActor_: (...args) => calls.audit.push(args)
  };
  vm.runInNewContext(archiveSource, context);
  return { context, calls };
}

const unpaidBill = {
  bill_id: 'B0000087',
  tenant_id: 'T000021',
  contract_id: 'C000020',
  room_id: 'R000020',
  room_name: '302',
  bill_month: '2026-12',
  total_amount: 8665,
  bill_status: 'issued',
  payment_status: 'unpaid',
  payment_id: ''
};
const activeRoom = { room_id: 'R000020', account_status: 'active' };

test('void cancels an unpaid bill in an active room and records the operation', () => {
  const { context, calls } = harness({ bills: [unpaidBill], rooms: [activeRoom] });
  const result = context.voidLandlordBillByLineUid_('U1', 'B0000087', '房客已退房，此期不收費');

  assert.equal(result.success, true);
  assert.equal(result.code, 'BILL_VOIDED');
  assert.equal(calls.cancel.length, 1);
  const [, billId, reason, guard] = calls.cancel[0];
  assert.equal(billId, 'B0000087');
  assert.equal(reason, '房客已退房，此期不收費');
  assert.equal(guard.require_closed_room_account, false);
  assert.equal(guard.total_amount, 8665);
  assert.equal(guard.bill_month, '2026-12');
  assert.equal(calls.audit[0][1], 'landlord_bill_void');
});

test('test archive still refuses a bill whose room account is active', () => {
  const { context, calls } = harness({ bills: [unpaidBill], rooms: [activeRoom] });
  const result = context.archiveTestLandlordBillByLineUid_('U1', 'B0000087', '測試帳單清理');

  assert.equal(result.success, false);
  assert.equal(result.code, 'ROOM_ACCOUNT_ACTIVE');
  assert.equal(calls.cancel.length, 0);
});

test('test archive keeps its closed-room guard and audit action', () => {
  const { context, calls } = harness({
    bills: [unpaidBill],
    rooms: [{ room_id: 'R000020', account_status: 'closed' }]
  });
  const result = context.archiveTestLandlordBillByLineUid_('U1', 'B0000087', '測試帳單清理');

  assert.equal(result.code, 'TEST_BILL_ARCHIVED');
  assert.equal(calls.cancel[0][3].require_closed_room_account, true);
  assert.equal(calls.audit[0][1], 'landlord_bill_test_archive');
});

test('void refuses paid bills, bills with a payment record, and short reasons', () => {
  const paid = harness({ bills: [{ ...unpaidBill, payment_status: 'paid' }], rooms: [activeRoom] });
  assert.equal(paid.context.voidLandlordBillByLineUid_('U1', 'B0000087', '房客已退房').code, 'BILL_NOT_UNPAID');

  const withPayment = harness({ bills: [{ ...unpaidBill, payment_id: 'PAY-1' }], rooms: [activeRoom] });
  assert.equal(withPayment.context.voidLandlordBillByLineUid_('U1', 'B0000087', '房客已退房').code, 'BILL_HAS_PAYMENT');

  const short = harness({ bills: [unpaidBill], rooms: [activeRoom] });
  assert.equal(short.context.voidLandlordBillByLineUid_('U1', 'B0000087', '退').code, 'VOID_REASON_TOO_SHORT');
  assert.equal(short.context.voidLandlordBillByLineUid_('U1', 'B0000087', '').code, 'MISSING_VOID_REASON');

  for (const h of [paid, withPayment, short]) assert.equal(h.calls.cancel.length, 0);
});

test('void is idempotent for an already voided bill and reports core failures', () => {
  const voided = harness({ bills: [{ ...unpaidBill, bill_status: 'cancelled' }], rooms: [activeRoom] });
  const again = voided.context.voidLandlordBillByLineUid_('U1', 'B0000087', '房客已退房');
  assert.equal(again.success, true);
  assert.equal(again.code, 'BILL_ALREADY_VOIDED');
  assert.equal(voided.calls.cancel.length, 0);

  const denied = harness({
    bills: [unpaidBill],
    rooms: [activeRoom],
    cancellation: { success: false, code: 'PERMISSION_DENIED', message: 'owner/admin only' }
  });
  assert.equal(denied.context.voidLandlordBillByLineUid_('U1', 'B0000087', '房客已退房').code, 'PERMISSION_DENIED');
  assert.equal(denied.calls.audit.length, 0);
});

test('landlord_bill_void is routed, audited, synced, documented, and on the arrears page', () => {
  const dispatcher = read('apps-script/程式碼.js');
  assert.match(dispatcher, /v2Action === 'landlord_bill_void'[\s\S]{0,200}voidWorkspaceLandlordBillByLineUid_/);
  assert.match(dispatcher,
    /useBridge && action === 'landlord_bill_void'[\s\S]{0,200}resolveLandlordReadBridgePrincipal_\(\)[\s\S]{0,300}voidWorkspaceLandlordBillByLineUid_\(\s*principal\.data\.principal_line_user_id/);
  assert.match(read('apps-script/V2_WORKSPACE_LANDLORD_ACCESS.js'),
    /function voidWorkspaceLandlordBillByLineUid_[\s\S]{0,200}'landlord_bill_void',\s*'payment_write'/);
  assert.match(read('apps-script/V2_READ_REPLICA_SYNC.js'), /landlord_bill_void/);
  assert.match(read('apps-script/V2_WORKSPACE_OPERATION_AUDIT.js'), /landlord_bill_void:\s*'作廢帳單'/);
  assert.match(read('docs/04-API-ROUTES.md'), /landlord_bill_void/);

  const page = read('landlord-arrears.html');
  assert.match(page, /async function voidBill\(/);
  assert.match(page, /'landlord_bill_void'/);
  assert.match(page, /void_reason:/);
  assert.match(page, /作廢帳單\s*<\/button>/);
  assert.match(page, /desktopReadActions = \{[\s\S]{0,400}landlord_bill_void: true/);
});
