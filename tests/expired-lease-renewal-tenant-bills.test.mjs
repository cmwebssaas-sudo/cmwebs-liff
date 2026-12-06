import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

function load(...files) {
  const context = { console };
  vm.createContext(context);
  for (const file of files) vm.runInContext(read(file), context, { filename: file });
  return context;
}

const oldLease = { contract_id: 'C000015', tenant_id: 'T000014', room_id: 'R000015', contract_status: 'active', end_date: '2026-10-03' };
const renewal = {
  contract_id: 'fb3af502', tenant_id: 'T000014', room_id: 'R000015', contract_status: 'pending_tenant_signature',
  contract_family_id: 'C000015', renewed_from_contract_id: 'C000015'
};
const otherRoom = { contract_id: 'C000099', tenant_id: 'T000014', room_id: 'R000099', contract_status: 'active' };
const stranger = { contract_id: 'C000050', tenant_id: 'T000050', room_id: 'R000015', contract_family_id: 'C000015' };
const contracts = [oldLease, renewal, otherRoom, stranger];

const bill = (id, contractId, extra = {}) => ({
  bill_id: id, workspace_id: 'W000001', tenant_id: 'T000014', contract_id: contractId, room_id: 'R000015',
  bill_month: '2026-12', due_date: '2026-12-10', total_amount: 8433, bill_status: 'issued', payment_status: 'unpaid', ...extra
});

test('lease family joins an expired lease and its unsigned renewal, nothing else', () => {
  const c = load('apps-script/V2_CANONICAL_BILLING_TRUTH.js');
  assert.deepEqual([...c.v2CanonicalLeaseFamilyContractIds_(contracts, oldLease)].sort(), ['C000015', 'FB3AF502']);
  assert.deepEqual([...c.v2CanonicalLeaseFamilyContractIds_(contracts, renewal)].sort(), ['C000015', 'FB3AF502']);
  assert.deepEqual([...c.v2CanonicalLeaseFamilyContractIds_(contracts, otherRoom)], ['C000099']);
});

test('tenant bill list shows the renewal bill while the tenant still resolves to the expired lease', () => {
  const c = load('apps-script/V2_CANONICAL_BILLING_TRUTH.js');
  const identity = {
    workspace_id: 'W000001', tenant_id: 'T000014', contract_id: 'C000015',
    contract_family_ids: c.v2CanonicalLeaseFamilyContractIds_(contracts, oldLease)
  };
  const bills = [
    bill('B0000079', 'C000015', { bill_month: '2026-11', payment_status: 'paid' }),
    bill('B0000102', 'fb3af502'),
    bill('B0000200', 'C000099'),
    bill('B0000300', 'C000050', { tenant_id: 'T000050' })
  ];
  const projection = c.v2CanonicalTenantBillingProjection_(bills, identity);
  assert.deepEqual([...projection.bills].map((b) => b.bill_id), ['B0000102', 'B0000079']);
  assert.equal(projection.latest_bill.bill_id, 'B0000102');

  const withoutFamily = c.v2CanonicalTenantBillingProjection_(bills, { ...identity, contract_family_ids: undefined });
  assert.deepEqual([...withoutFamily.bills].map((b) => b.bill_id), ['B0000079']);
});

test('tenant payment report accepts the renewal bill but still rejects an unrelated contract', () => {
  const c = load('apps-script/V2_CANONICAL_BILLING_TRUTH.js', 'apps-script/V2_TENANT_PAYMENT_REPORTS.js');
  const canonical = {
    line_user_id: 'U-tenant', workspace_id: 'W000001', tenant_id: 'T000014', contract_id: 'C000015', room_id: 'R000015',
    contract_family_ids: c.v2CanonicalLeaseFamilyContractIds_(contracts, oldLease)
  };
  const strict = { require_complete_identity: true };
  const row = (contractId) => ({ ...bill('B', contractId), tenant_line_user_id: 'U-tenant' });
  assert.equal(c.tenantPaymentReportBillMatchesCanonical_(row('fb3af502'), canonical, 'U-tenant', strict), true);
  assert.equal(c.tenantPaymentReportBillMatchesCanonical_(row('C000015'), canonical, 'U-tenant', strict), true);
  assert.equal(c.tenantPaymentReportBillMatchesCanonical_(row('C000099'), canonical, 'U-tenant', strict), false);
});

test('home tenant count keeps a tenant whose lease ended while the renewal is unsigned', () => {
  const source = read('apps-script/V2_WORKSPACE_DASHBOARD_NATIVE.js');
  assert.match(source,
    /const activeContracts =\s*data\.contracts\.filter\(function \(contract\) \{\s*return workspaceDashboardContractIsCurrent_\(contract\) \|\|\s*workspaceDashboardContractIsRenewalRecoveryEligible_\(contract\);/);
});
