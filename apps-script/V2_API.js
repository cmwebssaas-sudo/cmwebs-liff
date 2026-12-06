/**
 * Tenant Home read runtime depends on V2_TENANT_RUNTIME_RESOLVER.js.
 * V2_TENANT_RUNTIME_DATA_REPAIR.js is not a read-handler dependency.
 */

const V2_TIMEZONE = 'Asia/Taipei';
const V2_PAYMENT_REMINDER_MIN_DAYS_OVERDUE = 1;

const V2_SHEETS = {
  tenants: 'V2_tenants',
  contracts: 'V2_contracts',
  landlords: 'V2_landlords',
  tenantHomeView: 'V2_tenant_home_view',
  tenantBillView: 'V2_tenant_bill_view',
  landlordHomeView: 'V2_landlord_home_view',
  landlordArrearsView: 'V2_landlord_arrears_view',
  landlordTenantListView: 'V2_landlord_tenant_list_view',
  liffAccessLogs: 'V2_liff_access_logs',
  lineMessageLogs: 'V2_line_message_logs',
  paymentReports: 'V2_payment_reports',
  tenantMessages: 'V2_tenant_messages',

  bills: 'V2_bills',
  rooms: 'V2_rooms',
  properties: 'V2_properties',
  workspacePaymentAccounts:
    'V2_workspace_payment_accounts',
  legacyBillHistory: '3.歷史帳單總表'
};


function resolveTenantRequestLineUserId_(
  request,
  action,
  fallbackLineUserId
) {
  const parameter =
    request && request.parameter
      ? request.parameter
      : {};

  const testMode =
    String(parameter.test || '') ===
    '1';

  const tenantAction =
    /^tenant_/.test(
      String(action || '')
    );

  if (!testMode || !tenantAction) {
    return String(
      fallbackLineUserId || ''
    ).trim();
  }

  const testLineUserId =
    String(
      getRequiredScriptProperty_(
        'TEST_TENANT_LINE_UID'
      )
    ).trim();

  if (!testLineUserId) {
    throw new Error(
      'TEST_TENANT_LINE_UID is empty'
    );
  }

  return testLineUserId;
}


function getTenantReadBindingState_(lineUserId) {
  const result =
    getTenantBindingStatusByLineUid_(
      lineUserId
    );

  const data =
    result && result.data
      ? result.data
      : {};

  return {
    resolved:
      Boolean(
        result &&
        result.success === true
      ),
    bound:
      data.bound === true,
    accountActive:
      data.account_active === true,
    tenant:
      data.tenant || {},
    code:
      result && result.code
        ? result.code
        : '',
    message:
      result && result.message
        ? result.message
        : ''
  };
}


// ==================================================
// Tenant Home
// ==================================================

function getTenantHomeByLineUid(lineUserId) {
  const action = 'tenant_home';

  try {
    lineUserId = String(lineUserId || '').trim();

    if (!lineUserId) {
      logLiffAccess_({
        lineUserId: '',
        userId: '',
        role: 'tenant',
        action,
        targetId: '',
        result: 'failed',
        errorMessage: 'line_user_id is required'
      });

      return {
        success: false,
        code: 'MISSING_LINE_UID',
        message: '缺少 LINE UID',
        data: null
      };
    }

    const runtimeIdentity =
      resolveCanonicalTenantRuntimeByLineUid_(
        lineUserId,
        {
          include_bill_master: true
        }
      );

    if (
      !runtimeIdentity ||
      runtimeIdentity.success !== true
    ) {
      const bindingState =
        getTenantReadBindingState_(
          lineUserId
        );
      let code =
        runtimeIdentity && runtimeIdentity.code
          ? runtimeIdentity.code
          : 'TENANT_RUNTIME_RESOLUTION_ERROR';
      let message =
        runtimeIdentity && runtimeIdentity.message
          ? runtimeIdentity.message
          : '房客資料關聯不完整，請聯絡管理員';

      if (
        bindingState.resolved &&
        !bindingState.bound
      ) {
        code = 'TENANT_BINDING_REQUIRED';
        message =
          '查無房客綁定資料，請先完成身份綁定';
      } else if (
        bindingState.resolved &&
        bindingState.bound &&
        !bindingState.accountActive
      ) {
        code = 'ACCOUNT_NOT_ACTIVE';
        message = '帳號目前不是啟用狀態';
      }

      logLiffAccess_({
        lineUserId,
        userId:
          bindingState.tenant.user_id || '',
        role: 'tenant',
        action,
        targetId:
          bindingState.tenant.tenant_id || '',
        result: 'failed',
        errorMessage: code
      });

      return {
        success: false,
        code,
        message,
        data: null
      };
    }

    const canonical =
      runtimeIdentity.data;
    const tenantHome =
      canonical.tenant_home_rows[0] || {};
    const accountStatus =
      String(
        tenantHome.account_status ||
        canonical.account_status ||
        'active'
      )
        .trim()
        .toLowerCase();

    if (
      [
        'active',
        'enabled',
        'valid',
        'current',
        '啟用',
        '有效'
      ].indexOf(accountStatus) < 0
    ) {
      logLiffAccess_({
        lineUserId,
        userId: canonical.tenant_user_id,
        role: 'tenant',
        action,
        targetId: canonical.tenant_id,
        result: 'failed',
        errorMessage: 'account is not active'
      });

      return {
        success: false,
        code: 'ACCOUNT_NOT_ACTIVE',
        message: '帳號目前不是啟用狀態',
        data: null
      };
    }

    const tenantHomeData =
      tenantRuntimeHomeData_(
        canonical,
        tenantHome
      );
    const billing =
      v2CanonicalTenantBillingProjection_(
        canonical.bill_rows,
        canonical
      );
    const latestBill =
      billing.latest_bill || {};
    const data = Object.assign(
      {},
      tenantHomeData,
      {
        latest_bill_month:
          latestBill.bill_month || '',
        latest_due_date:
          latestBill.due_date || '',
        latest_total_amount:
          Number(latestBill.total_amount || 0),
        latest_payment_status:
          latestBill.bill_id
            ? v2CanonicalBillPaymentStatus_(
                latestBill.payment_status
              )
            : '',
        unpaid_bill_count:
          billing.unpaid_bill_count,
        unpaid_total_amount:
          billing.unpaid_total_amount
      }
    );

    logLiffAccess_({
      lineUserId,
      userId: canonical.tenant_user_id,
      role: 'tenant',
      action,
      targetId: canonical.tenant_id,
      result: 'success',
      errorMessage: ''
    });

    return {
      success: true,
      code: 'OK',
      message: '查詢成功',
      data
    };

  } catch (error) {
    logLiffAccess_({
      lineUserId: lineUserId || '',
      userId: '',
      role: 'tenant',
      action,
      targetId: '',
      result: 'failed',
      errorMessage: error.message
    });

    return {
      success: false,
      code:
        error && error.code
          ? error.code
          : 'SYSTEM_ERROR',
      message: '系統錯誤：' + error.message,
      data: null
    };
  }
}


function testGetTenantHomeByLineUid() {
  const ss = runtimeSpreadsheet_();
  const sheet = ss.getSheetByName(V2_SHEETS.tenantHomeView);

  const testLineUserId = sheet.getRange('A2').getValue();
  const result = getTenantHomeByLineUid(testLineUserId);

  Logger.log(JSON.stringify(result, null, 2));
}


// ==================================================
// Tenant Bills
// ==================================================

function tenantBillsRuntimeText_(value) {
  return String(
    value === undefined || value === null
      ? ''
      : value
  ).trim();
}


function tenantBillsRuntimeUpper_(value) {
  return tenantBillsRuntimeText_(value)
    .toUpperCase();
}


function tenantBillsRuntimeFirst_(row, keys) {
  row = row || {};

  for (
    let index = 0;
    index < keys.length;
    index += 1
  ) {
    const value =
      tenantBillsRuntimeText_(
        row[keys[index]]
      );

    if (value) {
      return value;
    }
  }

  return '';
}


function tenantBillsRuntimeError_(code, message) {
  const error = new Error(message || code);
  error.code = code;
  return error;
}


function tenantBillsRuntimeRequireOne_(
  rows,
  missingCode,
  duplicateCode,
  label
) {
  if (rows.length === 0) {
    throw tenantBillsRuntimeError_(
      missingCode,
      '找不到' + label
    );
  }

  if (rows.length > 1) {
    throw tenantBillsRuntimeError_(
      duplicateCode,
      label + '存在重複或衝突資料'
    );
  }

  return rows[0];
}


function tenantBillsRuntimeContractActive_(contract) {
  // A signed paper lease saved before its start day keeps its stored
  // `upcoming` label; its effective status follows the lease dates.
  const status =
    contractRenewalHistoryEffectiveStatus_(contract) ||
    tenantBillsRuntimeFirst_(
      contract,
      [
        'contract_status',
        'status',
        'account_status'
      ]
    ).toLowerCase();

  return [
    'active',
    'valid',
    'current',
    'enabled',
    '啟用',
    '有效'
  ].indexOf(status) >= 0;
}


function tenantBillsRuntimeFormatMonth_(value) {
  if (
    value instanceof Date &&
    !Number.isNaN(value.getTime())
  ) {
    return Utilities.formatDate(
      value,
      V2_TIMEZONE,
      'yyyy-MM'
    );
  }

  const text =
    tenantBillsRuntimeText_(value);

  if (!text) {
    return '';
  }

  let match =
    text.match(
      /^(\d{4})[-/](\d{1,2})$/
    );

  if (match) {
    return (
      match[1] +
      '-' +
      String(Number(match[2]))
        .padStart(2, '0')
    );
  }

  match = text.match(/^(\d{4})(\d{2})$/);

  if (match) {
    return match[1] + '-' + match[2];
  }

  const date = new Date(value);

  if (!Number.isNaN(date.getTime())) {
    return Utilities.formatDate(
      date,
      V2_TIMEZONE,
      'yyyy-MM'
    );
  }

  throw tenantBillsRuntimeError_(
    'INVALID_BILL_MONTH',
    '帳單月份格式不正確'
  );
}


function tenantBillsRuntimeNumber_(value) {
  const number = Number(
    tenantBillsRuntimeText_(value)
      .replace(/,/g, '')
  );

  return Number.isFinite(number)
    ? number
    : 0;
}


function tenantBillsRuntimeFormatDate_(value) {
  if (
    value instanceof Date &&
    !Number.isNaN(value.getTime())
  ) {
    return Utilities.formatDate(
      value,
      V2_TIMEZONE,
      'yyyy-MM-dd'
    );
  }

  const text =
    tenantBillsRuntimeText_(value);

  if (!text) {
    return '';
  }

  const match =
    text.match(
      /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/
    );

  if (match) {
    return (
      match[1] +
      '-' +
      String(Number(match[2]))
        .padStart(2, '0') +
      '-' +
      String(Number(match[3]))
        .padStart(2, '0')
    );
  }

  const date = new Date(value);

  if (!Number.isNaN(date.getTime())) {
    return Utilities.formatDate(
      date,
      V2_TIMEZONE,
      'yyyy-MM-dd'
    );
  }

  return text;
}


function tenantBillsRuntimeJsonSafeValue_(
  value,
  ancestors
) {
  if (value === undefined) {
    return '';
  }

  if (value === null) {
    return null;
  }

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw tenantBillsRuntimeError_(
        'INVALID_DATE_VALUE',
        '帳單回傳資料包含無效日期'
      );
    }

    return value.toISOString();
  }

  const valueType = typeof value;

  if (
    valueType === 'string' ||
    valueType === 'boolean'
  ) {
    return value;
  }

  if (valueType === 'number') {
    return Number.isFinite(value)
      ? value
      : null;
  }

  if (
    valueType === 'function' ||
    valueType === 'symbol' ||
    valueType === 'bigint'
  ) {
    throw tenantBillsRuntimeError_(
      'NON_SERIALIZABLE_VALUE',
      '帳單回傳資料包含不可序列化值'
    );
  }

  if (valueType !== 'object') {
    return tenantBillsRuntimeText_(value);
  }

  ancestors = ancestors || [];

  if (ancestors.indexOf(value) >= 0) {
    throw tenantBillsRuntimeError_(
      'CIRCULAR_RESPONSE_VALUE',
      '帳單回傳資料包含循環參照'
    );
  }

  ancestors.push(value);

  let result;

  if (Array.isArray(value)) {
    result = value.map(function (item) {
      return tenantBillsRuntimeJsonSafeValue_(
        item,
        ancestors
      );
    });
  } else {
    result = {};

    Object.keys(value).forEach(function (key) {
      result[key] =
        tenantBillsRuntimeJsonSafeValue_(
          value[key],
          ancestors
        );
    });
  }

  ancestors.pop();
  return result;
}


function tenantBillsRuntimeIdentityRows_(
  rows,
  identity
) {
  const workspaceId =
    tenantBillsRuntimeUpper_(
      identity.workspace_id
    );
  const scoped =
    (rows || []).filter(function (row) {
      return (
        tenantBillsRuntimeUpper_(
          row.workspace_id
        ) === workspaceId
      );
    });
  const lineMatches =
    scoped.filter(function (row) {
      return (
        tenantBillsRuntimeFirst_(
          row,
          [
            'tenant_line_user_id',
            'tenant_line_uid',
            'line_user_id'
          ]
        ) === identity.line_user_id
      );
    });

  if (lineMatches.length > 0) {
    return {
      source: 'line_user_id',
      rows: lineMatches
    };
  }

  const userMatches =
    scoped.filter(function (row) {
      return (
        identity.tenant_user_id &&
        tenantBillsRuntimeFirst_(
          row,
          ['tenant_user_id', 'user_id']
        ) === identity.tenant_user_id
      );
    });

  if (userMatches.length > 0) {
    return {
      source: 'tenant_user_id',
      rows: userMatches
    };
  }

  return {
    source: 'tenant_id',
    rows:
      scoped.filter(function (row) {
        return (
          tenantBillsRuntimeUpper_(
            row.tenant_id
          ) ===
          tenantBillsRuntimeUpper_(
            identity.tenant_id
          )
        );
      })
  };
}


function tenantBillsRuntimeResolveIdentity_(
  lineUserId
) {
  lineUserId =
    tenantBillsRuntimeText_(
      lineUserId
    );

  if (!lineUserId) {
    throw tenantBillsRuntimeError_(
      'MISSING_LINE_UID',
      '缺少 LINE UID'
    );
  }

  const tenants =
    getSheetObjects_(
      V2_SHEETS.tenants
    );
  const tenantMatches =
    tenants.filter(function (tenant) {
      return (
        tenantBillsRuntimeFirst_(
          tenant,
          [
            'tenant_line_user_id',
            'tenant_line_uid',
            'line_user_id'
          ]
        ) === lineUserId
      );
    });
  const tenant =
    tenantBillsRuntimeRequireOne_(
      tenantMatches,
      'TENANT_NOT_FOUND',
      'MULTIPLE_TENANTS_FOUND',
      '房客主資料'
    );
  const accountStatus =
    tenantBillsRuntimeFirst_(
      tenant,
      [
        'account_status',
        'tenant_account_status',
        'status'
      ]
    ).toLowerCase() || 'active';

  if (
    [
      'active',
      'enabled',
      'valid',
      'current',
      '啟用',
      '有效'
    ].indexOf(accountStatus) < 0
  ) {
    throw tenantBillsRuntimeError_(
      'ACCOUNT_NOT_ACTIVE',
      '房客帳號目前不是啟用狀態'
    );
  }

  const tenantId =
    tenantBillsRuntimeText_(
      tenant.tenant_id
    );
  const tenantUserId =
    tenantBillsRuntimeFirst_(
      tenant,
      ['tenant_user_id', 'user_id']
    );

  if (!tenantId) {
    throw tenantBillsRuntimeError_(
      'TENANT_ID_MISSING',
      '房客主資料缺少 tenant_id'
    );
  }

  const contracts =
    getSheetObjects_(
      V2_SHEETS.contracts
    );
  let contractMatches =
    contracts.filter(function (contract) {
      return (
        tenantBillsRuntimeUpper_(
          contract.tenant_id
        ) ===
          tenantBillsRuntimeUpper_(tenantId) &&
        tenantBillsRuntimeContractActive_(
          contract
        )
      );
    });

  if (
    contractMatches.length === 0 &&
    tenantUserId
  ) {
    contractMatches =
      contracts.filter(function (contract) {
        return (
          tenantBillsRuntimeFirst_(
            contract,
            ['tenant_user_id', 'user_id']
          ) === tenantUserId &&
          tenantBillsRuntimeContractActive_(
            contract
          )
        );
      });
  }

  const currentContractId =
    tenantBillsRuntimeText_(
      tenant.current_contract_id
    );

  if (
    contractMatches.length > 1 &&
    currentContractId
  ) {
    contractMatches =
      contractMatches.filter(function (contract) {
        return (
          tenantBillsRuntimeText_(
            contract.contract_id
          ) === currentContractId
        );
      });
  }

  const contract =
    tenantBillsRuntimeRequireOne_(
      contractMatches,
      'ACTIVE_CONTRACT_NOT_FOUND',
      'MULTIPLE_ACTIVE_CONTRACTS_FOUND',
      '有效租約'
    );
  const workspaceIds = {};

  [
    tenant.workspace_id,
    contract.workspace_id
  ].forEach(function (value) {
    const normalized =
      tenantBillsRuntimeUpper_(value);

    if (normalized) {
      workspaceIds[normalized] = true;
    }
  });

  if (Object.keys(workspaceIds).length !== 1) {
    throw tenantBillsRuntimeError_(
      Object.keys(workspaceIds).length === 0
        ? 'WORKSPACE_ID_MISSING'
        : 'TENANT_BILLS_WORKSPACE_CONFLICT',
      '房客與租約的 Workspace 關聯不完整'
    );
  }

  const workspaceId =
    Object.keys(workspaceIds)[0];
  const contractTenantId =
    tenantBillsRuntimeText_(
      contract.tenant_id
    );
  const contractTenantUserId =
    tenantBillsRuntimeFirst_(
      contract,
      ['tenant_user_id', 'user_id']
    );

  if (
    contractTenantId &&
    tenantBillsRuntimeUpper_(
      contractTenantId
    ) !== tenantBillsRuntimeUpper_(tenantId)
  ) {
    throw tenantBillsRuntimeError_(
      'TENANT_CONTRACT_CONFLICT',
      '租約 tenant_id 與房客主資料不一致'
    );
  }

  if (
    tenantUserId &&
    contractTenantUserId &&
    contractTenantUserId !== tenantUserId
  ) {
    throw tenantBillsRuntimeError_(
      'TENANT_USER_CONFLICT',
      '租約 tenant_user_id 與房客主資料不一致'
    );
  }

  return {
    line_user_id: lineUserId,
    tenant_id: tenantId,
    tenant_user_id:
      tenantUserId || contractTenantUserId,
    tenant_name:
      tenantBillsRuntimeFirst_(
        tenant,
        ['tenant_name', 'name']
      ) || tenantBillsRuntimeText_(
        contract.tenant_name
      ),
    contract_id:
      tenantBillsRuntimeText_(
        contract.contract_id
      ),
    contract_family_ids:
      typeof v2CanonicalLeaseFamilyContractIds_ !== 'function'
        ? [tenantBillsRuntimeText_(contract.contract_id)]
        : v2CanonicalLeaseFamilyContractIds_(
        contracts,
        contract
      ),
    workspace_id: workspaceId,
    property_id:
      tenantBillsRuntimeFirst_(
        contract,
        ['property_id']
      ) || tenantBillsRuntimeText_(
        tenant.property_id
      ),
    room_id:
      tenantBillsRuntimeFirst_(
        contract,
        ['room_id']
      ) || tenantBillsRuntimeText_(
        tenant.room_id
      ),
    room_name:
      tenantBillsRuntimeFirst_(
        contract,
        ['room_name', 'room_no']
      ) || tenantBillsRuntimeFirst_(
        tenant,
        ['room_name', 'room_no', 'room_list']
      ),
    contract_row: contract,
    account_status: accountStatus
  };
}


function tenantBillsRuntimeRowsByBillId_(rows) {
  const byId = {};

  (rows || []).forEach(function (row) {
    const billId =
      tenantBillsRuntimeText_(
        row.bill_id
      );

    if (!billId) {
      return;
    }

    const key =
      tenantBillsRuntimeUpper_(billId);

    if (byId[key]) {
      throw tenantBillsRuntimeError_(
        'DUPLICATE_BILL_ID',
        '帳單編號存在重複資料'
      );
    }

    byId[key] = row;
  });

  return byId;
}


function tenantBillsRuntimePublicBill_(
  row,
  identity
) {
  return {
    user_id:
      tenantBillsRuntimeFirst_(
        row,
        ['tenant_user_id', 'user_id']
      ) || identity.tenant_user_id,
    tenant_id:
      identity.tenant_id,
    tenant_name:
      tenantBillsRuntimeText_(
        row.tenant_name
      ) || identity.tenant_name,
    workspace_id:
      identity.workspace_id,
    contract_id:
      tenantBillsRuntimeText_(
        row.contract_id
      ) || identity.contract_id,
    property_id:
      tenantBillsRuntimeText_(
        row.property_id
      ) || identity.property_id,
    room_id:
      tenantBillsRuntimeText_(
        row.room_id
      ) || identity.room_id,
    room_name:
      tenantBillsRuntimeText_(
        row.room_name
      ) || identity.room_name,
    bill_id:
      tenantBillsRuntimeText_(
        row.bill_id
      ),
    bill_month:
      tenantBillsRuntimeFormatMonth_(
        row.bill_month ||
        row.billing_month
      ),
    due_date:
      tenantBillsRuntimeFormatDate_(
        row.due_date
      ),
    rent_amount:
      tenantBillsRuntimeNumber_(
        row.rent_amount
      ),
    management_fee:
      tenantBillsRuntimeNumber_(
        row.management_fee
      ),
    previous_meter:
      tenantBillsRuntimeJsonSafeValue_(
        row.previous_meter
      ),
    current_meter_reading:
      tenantBillsRuntimeJsonSafeValue_(
        row.current_meter_reading
      ),
    electricity_usage:
      tenantBillsRuntimeNumber_(
        row.electricity_usage
      ),
    electricity_fee_rate:
      tenantBillsRuntimeNumber_(
        row.electricity_fee_rate
      ),
    equipment_fee_rate:
      tenantBillsRuntimeNumber_(
        row.equipment_fee_rate
      ),
    electricity_amount:
      tenantBillsRuntimeNumber_(
        row.electricity_amount
      ),
    equipment_amount:
      tenantBillsRuntimeNumber_(
        row.equipment_amount
      ),
    other_amount:
      tenantBillsRuntimeNumber_(
        row.other_amount
      ),
    discount_amount:
      tenantBillsRuntimeNumber_(
        row.discount_amount
      ),
    total_amount:
      tenantBillsRuntimeNumber_(
        row.total_amount
      ),
    bill_status:
      tenantBillsRuntimeText_(
        row.bill_status
      ),
    payment_status:
      v2CanonicalBillPaymentStatus_(
        row.payment_status
      ),
    sent_status:
      tenantBillsRuntimeText_(
        row.sent_status
      ),
    tenant_visible_note:
      tenantBillsRuntimeText_(
        row.tenant_visible_note
      ),
    updated_at:
      tenantBillsRuntimeJsonSafeValue_(
        row.updated_at
      )
  };
}


function tenantBillsRuntimePaymentAccountRows_() {
  const ss = runtimeSpreadsheet_();
  const sheet = ss.getSheetByName(
    V2_SHEETS.workspacePaymentAccounts
  );

  if (!sheet) {
    return [];
  }

  const values =
    runtimeSnapshotGetValues_(sheet);

  if (!values || values.length < 2) {
    return [];
  }

  const headers = values[0].map(
    tenantBillsRuntimeText_
  );

  return values
    .slice(1)
    .filter(function (row) {
      return row.some(function (cell) {
        return cell !== '' && cell !== null;
      });
    })
    .map(function (row) {
      const payment = {};

      headers.forEach(function (header, index) {
        if (header) {
          payment[header] = row[index];
        }
      });

      return payment;
    });
}


function tenantBillsRuntimeDefaultPaymentAccount_(
  identity
) {
  const workspaceId =
    tenantBillsRuntimeUpper_(
      identity.workspace_id
    );
  const accounts =
    tenantBillsRuntimePaymentAccountRows_()
      .filter(function (payment) {
        return (
          tenantBillsRuntimeUpper_(
            payment.workspace_id
          ) === workspaceId &&
          tenantBillsRuntimeText_(
            payment.account_status ||
            'active'
          ).toLowerCase() !== 'archived'
        );
      });
  const payment =
    accounts.find(function (item) {
      return [
        'true',
        '1',
        'yes',
        'y',
        '是'
      ].indexOf(
        tenantBillsRuntimeText_(
          item.is_default
        ).toLowerCase()
      ) >= 0;
    }) ||
    accounts[0] ||
    null;

  const workspacePaymentAccount =
    tenantBillsRuntimePublicPaymentAccount_(
      payment
    );

  if (workspacePaymentAccount) {
    return workspacePaymentAccount;
  }

  const contractPaymentAccount =
    tenantBillsRuntimeContractPaymentAccount_(
      identity.contract_row
    );

  if (contractPaymentAccount) {
    return contractPaymentAccount;
  }

  return tenantBillsRuntimeContractLandlordPaymentAccount_(
    identity
  );
}


function tenantBillsRuntimePublicPaymentAccount_(
  payment
) {
  payment = payment || {};

  const bankAccount =
    tenantBillsRuntimeText_(
      payment.bank_account
    );

  if (!bankAccount) {
    return null;
  }

  return {
    bank_code:
      tenantBillsRuntimeText_(
        payment.bank_code
      ),
    bank_name:
      tenantBillsRuntimeText_(
        payment.bank_name
      ),
    branch_name:
      tenantBillsRuntimeText_(
        payment.branch_name
      ),
    bank_account:
      bankAccount,
    bank_account_name:
      tenantBillsRuntimeText_(
        payment.bank_account_name
      ),
    bank_account_cover_available:
      Boolean(
        tenantBillsRuntimeText_(
          payment.bank_account_cover_file_id
        )
      ),
    bank_account_cover_file_name:
      tenantBillsRuntimeText_(
        payment.bank_account_cover_file_name
      ),
    payment_note:
      tenantBillsRuntimeText_(
        payment.payment_note
      )
  };
}


function tenantBillsRuntimeContractPaymentAccount_(
  contract
) {
  contract = contract || {};

  return tenantBillsRuntimePublicPaymentAccount_({
    bank_code:
      tenantBillsRuntimeFirst_(
        contract,
        ['bank_code', 'landlord_bank_code']
      ),
    bank_name:
      tenantBillsRuntimeFirst_(
        contract,
        ['bank_name', 'landlord_bank_name']
      ),
    branch_name:
      tenantBillsRuntimeFirst_(
        contract,
        [
          'branch_name',
          'bank_branch',
          'landlord_bank_branch'
        ]
      ),
    bank_account:
      tenantBillsRuntimeFirst_(
        contract,
        [
          'bank_account',
          'landlord_bank_account',
          'payment_account'
        ]
      ),
    bank_account_name:
      tenantBillsRuntimeFirst_(
        contract,
        [
          'bank_account_name',
          'landlord_bank_account_name',
          'account_name'
        ]
      ),
    payment_note:
      tenantBillsRuntimeFirst_(
        contract,
        ['payment_note', 'bank_note']
      )
  });
}


function tenantBillsRuntimeContractLandlordPaymentAccount_(
  identity
) {
  identity = identity || {};

  const landlordId =
    tenantBillsRuntimeUpper_(
      tenantBillsRuntimeCanonicalLandlordId_(
        identity
      )
    );
  const workspaceId =
    tenantBillsRuntimeUpper_(
      identity.workspace_id
    );

  if (!landlordId || !workspaceId) {
    return null;
  }

  const matchingLandlords =
    getSheetObjects_(
      V2_SHEETS.landlords
    ).filter(function (landlord) {
      const status =
        tenantBillsRuntimeText_(
          landlord.account_status || 'active'
        ).toLowerCase();

      return (
        tenantBillsRuntimeUpper_(
          landlord.landlord_id
        ) === landlordId &&
        tenantBillsRuntimeUpper_(
          landlord.workspace_id
        ) === workspaceId &&
        ['archived', 'inactive', 'disabled'].indexOf(
          status
        ) < 0
      );
    });

  if (matchingLandlords.length !== 1) {
    return null;
  }

  const landlord = matchingLandlords[0];

  return tenantBillsRuntimePublicPaymentAccount_({
    bank_code:
      tenantBillsRuntimeFirst_(
        landlord,
        ['bank_code', 'landlord_bank_code']
      ),
    bank_name:
      tenantBillsRuntimeFirst_(
        landlord,
        [
          'bank_name',
          'landlord_bank_name',
          'remittance_bank',
          '銀行',
          '銀行名稱'
        ]
      ),
    branch_name:
      tenantBillsRuntimeFirst_(
        landlord,
        [
          'branch_name',
          'bank_branch',
          'landlord_bank_branch'
        ]
      ),
    bank_account:
      tenantBillsRuntimeFirst_(
        landlord,
        [
          'bank_account',
          'landlord_bank_account',
          'payment_account',
          'remittance_account',
          '銀行帳號',
          '匯款帳號'
        ]
      ),
    bank_account_name:
      tenantBillsRuntimeFirst_(
        landlord,
        [
          'bank_account_name',
          'landlord_bank_account_name',
          'account_name',
          '戶名',
          '帳戶名稱'
        ]
      ),
    payment_note:
      tenantBillsRuntimeFirst_(
        landlord,
        ['payment_note', 'bank_note', '匯款備註']
      )
  });
}


function tenantBillsRuntimeCanonicalLandlordId_(
  identity
) {
  identity = identity || {};

  const contract =
    identity.contract_row || {};
  const directLandlordId =
    tenantBillsRuntimeFirst_(
      contract,
      ['landlord_id']
    );

  if (directLandlordId) {
    return directLandlordId;
  }

  const workspaceId =
    tenantBillsRuntimeUpper_(
      identity.workspace_id
    );
  const roomId =
    tenantBillsRuntimeUpper_(
      identity.room_id
    );
  const identityPropertyId =
    tenantBillsRuntimeUpper_(
      identity.property_id
    );

  if (!workspaceId || !roomId) {
    return '';
  }

  const ss = runtimeSpreadsheet_();

  if (
    !ss.getSheetByName(V2_SHEETS.rooms) ||
    !ss.getSheetByName(V2_SHEETS.properties)
  ) {
    return '';
  }

  const matchingRooms =
    getSheetObjects_(
      V2_SHEETS.rooms
    ).filter(function (room) {
      const status =
        tenantBillsRuntimeText_(
          room.account_status ||
          room.room_status ||
          'active'
        ).toLowerCase();

      return (
        tenantBillsRuntimeUpper_(
          room.workspace_id
        ) === workspaceId &&
        tenantBillsRuntimeUpper_(
          room.room_id
        ) === roomId &&
        ['archived', 'inactive', 'disabled'].indexOf(
          status
        ) < 0
      );
    });

  if (matchingRooms.length !== 1) {
    return '';
  }

  const room = matchingRooms[0];
  const roomPropertyId =
    tenantBillsRuntimeUpper_(
      room.property_id
    );

  if (
    !roomPropertyId ||
    (
      identityPropertyId &&
      roomPropertyId !== identityPropertyId
    )
  ) {
    return '';
  }

  const matchingProperties =
    getSheetObjects_(
      V2_SHEETS.properties
    ).filter(function (property) {
      const status =
        tenantBillsRuntimeText_(
          property.account_status ||
          property.property_status ||
          'active'
        ).toLowerCase();

      return (
        tenantBillsRuntimeUpper_(
          property.workspace_id
        ) === workspaceId &&
        tenantBillsRuntimeUpper_(
          property.property_id
        ) === roomPropertyId &&
        ['archived', 'inactive', 'disabled'].indexOf(
          status
        ) < 0
      );
    });

  if (matchingProperties.length !== 1) {
    return '';
  }

  const property = matchingProperties[0];
  const landlordIds = {};

  [
    room.landlord_id,
    property.landlord_id
  ].forEach(function (value) {
    const normalized =
      tenantBillsRuntimeUpper_(value);

    if (normalized) {
      landlordIds[normalized] = true;
    }
  });

  return Object.keys(landlordIds).length === 1
    ? Object.keys(landlordIds)[0]
    : '';
}


function tenantBillsRuntimePayload_(lineUserId) {
  const identity =
    tenantBillsRuntimeResolveIdentity_(
      lineUserId
    );
  const masterSelection =
    tenantBillsRuntimeIdentityRows_(
      getSheetObjects_(
        V2_SHEETS.bills
      ),
      identity
    );
  const source = 'V2_bills_canonical';
  const billing =
    v2CanonicalTenantBillingProjection_(
      masterSelection.rows,
      identity
    );
  const rows = billing.bills;
  const paymentAccount =
    tenantBillsRuntimeDefaultPaymentAccount_(
      identity
    );

  tenantBillsRuntimeRowsByBillId_(rows);

  const bills =
    rows
      .map(function (row) {
        return tenantBillsRuntimePublicBill_(
          row,
          identity
        );
      })
      .sort(function (a, b) {
        const monthCompare =
          b.bill_month.localeCompare(
            a.bill_month
          );

        return monthCompare !== 0
          ? monthCompare
          : b.bill_id.localeCompare(a.bill_id);
      });
  const tenant = {
    tenant_id: identity.tenant_id,
    tenant_user_id:
      identity.tenant_user_id,
    tenant_name:
      identity.tenant_name,
    contract_id:
      identity.contract_id,
    workspace_id:
      identity.workspace_id,
    property_id:
      identity.property_id,
    room_id:
      identity.room_id,
    room_name:
      identity.room_name,
    account_status:
      identity.account_status
  };
  const payload = {
    tenant: tenant,
    bills: bills,
    payment_account:
      paymentAccount,
    count: bills.length
  };

  return tenantBillsRuntimeJsonSafeValue_({
    success: true,
    ok: true,
    code:
      bills.length > 0
        ? 'OK'
        : 'OK_EMPTY',
    message:
      bills.length > 0
        ? '查詢成功'
        : '目前沒有帳單',
    tenant: tenant,
    bills: bills,
    items: bills,
    payment_account:
      paymentAccount,
    count: bills.length,
    source: source,
    identity_match:
      rows.length > 0
        ? masterSelection.source
        : '',
    data: payload
  });
}


function tenantBillsRuntimeFailure_(error) {
  const code =
    error && error.code
      ? error.code
      : 'TENANT_BILLS_RUNTIME_ERROR';
  const message =
    error && error.message
      ? error.message
      : '房客帳單資料讀取失敗';
  const payload = {
    tenant: null,
    bills: [],
    payment_account: null,
    count: 0
  };

  return {
    success: false,
    ok: false,
    code: code,
    message: message,
    tenant: null,
    bills: [],
    items: [],
    payment_account: null,
    count: 0,
    data: payload
  };
}


function getTenantBillsRuntimePayloadByLineUid_(
  lineUserId
) {
  try {
    return tenantBillsRuntimePayload_(
      lineUserId
    );
  } catch (error) {
    return tenantBillsRuntimeFailure_(
      error
    );
  }
}


function getTenantBillsByLineUid(lineUserId) {
  const action = 'tenant_bills';
  const result =
    getTenantBillsRuntimePayloadByLineUid_(
      lineUserId
    );
  const tenant = result.tenant || {};

  logLiffAccess_({
    lineUserId:
      tenantBillsRuntimeText_(lineUserId),
    userId:
      tenant.tenant_user_id || '',
    role: 'tenant',
    action: action,
    targetId:
      tenant.tenant_id || '',
    result:
      result.ok === true
        ? 'success'
        : 'failed',
    errorMessage:
      result.ok === true
        ? ''
        : result.code,
    notes:
      result.ok === true
        ? (
            'count=' +
            result.count +
            ', source=' +
            result.source
          )
        : ''
  });

  return result;
}


function testGetTenantBillsRuntimePayload() {
  const lineUserId =
    getRequiredScriptProperty_(
      'TEST_TENANT_LINE_UID'
    );
  const result =
    getTenantBillsRuntimePayloadByLineUid_(
      lineUserId
    );

  Logger.log(
    JSON.stringify(
      result,
      null,
      2
    )
  );

  return result;
}


function tenantBillsRuntimeJsonSafetyReport_(value) {
  const report = {
    date_paths: [],
    undefined_paths: [],
    circular_paths: [],
    non_serializable_paths: []
  };

  function inspect_(item, path, ancestors) {
    if (item === undefined) {
      report.undefined_paths.push(path);
      return;
    }

    if (item === null) {
      return;
    }

    if (item instanceof Date) {
      report.date_paths.push(path);
      return;
    }

    const itemType = typeof item;

    if (
      itemType === 'function' ||
      itemType === 'symbol' ||
      itemType === 'bigint'
    ) {
      report.non_serializable_paths.push(
        path
      );
      return;
    }

    if (itemType !== 'object') {
      return;
    }

    if (ancestors.indexOf(item) >= 0) {
      report.circular_paths.push(path);
      return;
    }

    ancestors.push(item);

    Object.keys(item).forEach(function (key) {
      inspect_(
        item[key],
        path + '.' + key,
        ancestors
      );
    });

    ancestors.pop();
  }

  inspect_(value, '$', []);
  return report;
}


function testTenantBillsApiResponse() {
  const lineUserId =
    getRequiredScriptProperty_(
      'TEST_TENANT_LINE_UID'
    );
  const response =
    getTenantBillsRuntimePayloadByLineUid_(
      lineUserId
    );
  const bills =
    Array.isArray(response.bills)
      ? response.bills
      : [];
  const firstBill = bills[0] || {};
  const safety =
    tenantBillsRuntimeJsonSafetyReport_(
      response
    );
  let serialized = '';
  let stringifyError = '';

  try {
    serialized = JSON.stringify(response);
  } catch (error) {
    stringifyError =
      error && error.message
        ? error.message
        : String(error);
  }

  const result = {
    handler_response: response,
    success: response.success === true,
    ok: response.ok === true,
    success_ok_consistent:
      (response.success === true) ===
      (response.ok === true),
    error:
      tenantBillsRuntimeText_(
        response.error
      ),
    code:
      tenantBillsRuntimeText_(
        response.code
      ),
    message:
      tenantBillsRuntimeText_(
        response.message
      ),
    bills_is_array:
      Array.isArray(response.bills),
    data_bills_is_array:
      Boolean(
        response.data &&
        Array.isArray(
          response.data.bills
        )
      ),
    top_level_and_data_bills_match:
      Boolean(
        response.data &&
        JSON.stringify(response.bills) ===
          JSON.stringify(
            response.data.bills
          )
      ),
    bills_length: bills.length,
    first_bill: {
      bill_id:
        tenantBillsRuntimeText_(
          firstBill.bill_id
        ),
      bill_month:
        tenantBillsRuntimeText_(
          firstBill.bill_month
        ),
      bill_status:
        tenantBillsRuntimeText_(
          firstBill.bill_status
        ),
      payment_status:
        tenantBillsRuntimeText_(
          firstBill.payment_status
        )
    },
    json_stringify_success:
      Boolean(serialized) &&
      !stringifyError,
    json_stringify_error:
      stringifyError,
    contains_date:
      safety.date_paths.length > 0,
    contains_undefined:
      safety.undefined_paths.length > 0,
    contains_circular_reference:
      safety.circular_paths.length > 0,
    contains_non_serializable_value:
      safety
        .non_serializable_paths
        .length > 0,
    serialization_findings: safety
  };

  Logger.log(
    JSON.stringify(
      result,
      null,
      2
    )
  );

  return result;
}


// ==================================================
// Landlord Home
// ==================================================

function getLandlordHomeByLineUid(lineUserId) {
  const action = 'landlord_home';

  try {
    lineUserId = String(lineUserId || '').trim();

    if (!lineUserId) {
      logLiffAccess_({
        lineUserId: '',
        userId: '',
        role: 'landlord',
        action,
        targetId: '',
        result: 'failed',
        errorMessage: 'line_user_id is required'
      });

      return {
        success: false,
        code: 'MISSING_LINE_UID',
        message: '缺少 LINE UID',
        data: null
      };
    }

    const rows = getSheetObjects_(V2_SHEETS.landlordHomeView);

    const landlordHome = rows.find(row => {
      return String(row.line_user_id || '').trim() === lineUserId;
    });

    if (!landlordHome) {
      logLiffAccess_({
        lineUserId,
        userId: '',
        role: 'landlord',
        action,
        targetId: '',
        result: 'failed',
        errorMessage: 'landlord home not found'
      });

      return {
        success: false,
        code: 'LANDLORD_NOT_FOUND',
        message: '查無房東資料，請先完成身份綁定',
        data: null
      };
    }

    if (String(landlordHome.account_status || '').toLowerCase() !== 'active') {
      logLiffAccess_({
        lineUserId,
        userId: landlordHome.user_id,
        role: 'landlord',
        action,
        targetId: landlordHome.landlord_id,
        result: 'failed',
        errorMessage: 'account is not active'
      });

      return {
        success: false,
        code: 'ACCOUNT_NOT_ACTIVE',
        message: '帳號目前不是啟用狀態',
        data: null
      };
    }

    const data = {
      line_user_id: landlordHome.line_user_id,
      user_id: landlordHome.user_id,
      landlord_id: landlordHome.landlord_id,
      landlord_name: landlordHome.landlord_name,

      room_count: Number(landlordHome.room_count || 0),
      tenant_count: Number(landlordHome.tenant_count || 0),

      latest_bill_month: landlordHome.latest_bill_month,
      latest_bill_count: Number(landlordHome.latest_bill_count || 0),
      latest_total_amount: Number(landlordHome.latest_total_amount || 0),

      unpaid_bill_count: Number(landlordHome.unpaid_bill_count || 0),
      unpaid_total_amount: Number(landlordHome.unpaid_total_amount || 0),

      paid_bill_count: Number(landlordHome.paid_bill_count || 0),
      paid_total_amount: Number(landlordHome.paid_total_amount || 0),

      account_status: landlordHome.account_status,
      updated_at: landlordHome.updated_at
    };

    logLiffAccess_({
      lineUserId,
      userId: landlordHome.user_id,
      role: 'landlord',
      action,
      targetId: landlordHome.landlord_id,
      result: 'success',
      errorMessage: ''
    });

    return {
      success: true,
      code: 'OK',
      message: '查詢成功',
      data
    };

  } catch (error) {
    logLiffAccess_({
      lineUserId: lineUserId || '',
      userId: '',
      role: 'landlord',
      action,
      targetId: '',
      result: 'failed',
      errorMessage: error.message
    });

    return {
      success: false,
      code: 'SYSTEM_ERROR',
      message: '系統錯誤：' + error.message,
      data: null
    };
  }
}


function testGetLandlordHomeByLineUid() {
  const ss = runtimeSpreadsheet_();
  const sheet = ss.getSheetByName(V2_SHEETS.landlordHomeView);

  const testLineUserId = sheet.getRange('A2').getValue();
  const result = getLandlordHomeByLineUid(testLineUserId);

  Logger.log(JSON.stringify(result, null, 2));
}


// ==================================================
// Landlord Arrears
// ==================================================

// ==================================================
// Landlord Arrears
// 欠款頁直接讀取 V2_bills 即時狀態
// ==================================================

/**
 * 解析欠款頁的房客顯示身份。
 *
 * V2_bills 內的 tenant_name 是建立帳單時留下的快照，紙本補登、
 * 重新綁定或房客名稱修正後可能變成舊值。房東房客名單 view 才是
 * 房東目前看到的同房號身份；先用 tenant_id + room_id 精確比對，
 * 再退回同 tenant_id 的房客主檔，最後才保留帳單快照。
 */
function v2ResolveLandlordArrearsTenantIdentity_(
  bill,
  landlordId,
  landlordTenantRows,
  tenantRows
) {
  const source = bill || {};
  const safeLandlordId = String(landlordId || '').trim();
  const billTenantId = String(source.tenant_id || '').trim();
  const billUserId = String(
    source.tenant_user_id || source.user_id || ''
  ).trim();
  const billWorkspaceId = String(source.workspace_id || '').trim();
  const billRoomId = String(source.room_id || '').trim();
  const candidates = [];

  [
    {
      rows: Array.isArray(landlordTenantRows) ? landlordTenantRows : [],
      sourcePriority: 2
    },
    {
      rows: Array.isArray(tenantRows) ? tenantRows : [],
      sourcePriority: 1
    }
  ].forEach(function (sourceGroup) {
    sourceGroup.rows.forEach(function (row) {
      const candidate = row || {};
      const candidateLandlordId = String(
        candidate.landlord_id || ''
      ).trim();
      const candidateWorkspaceId = String(
        candidate.workspace_id || ''
      ).trim();
      const candidateTenantId = String(
        candidate.tenant_id || ''
      ).trim();
      const candidateUserId = String(
        candidate.tenant_user_id || candidate.user_id || ''
      ).trim();
      const candidateRoomId = String(
        candidate.room_id || ''
      ).trim();
      const candidateName = String(
        candidate.tenant_name || candidate.display_name || candidate.name || ''
      ).trim();
      const candidateRoomName = String(
        candidate.room_name || candidate.room_list || ''
      ).trim();
      const roomMatch = Boolean(
        billRoomId &&
        candidateRoomId &&
        candidateRoomId === billRoomId
      );
      const roomNameMatch = Boolean(
        source.room_name &&
        candidateRoomName &&
        candidateRoomName === String(source.room_name).trim()
      );
      const tenantMatch = Boolean(
        billTenantId &&
        candidateTenantId === billTenantId
      );
      const userMatch = Boolean(
        billUserId &&
        candidateUserId === billUserId
      );

      if (
        !candidateName ||
        (safeLandlordId && candidateLandlordId && candidateLandlordId !== safeLandlordId) ||
        (billWorkspaceId && candidateWorkspaceId && candidateWorkspaceId !== billWorkspaceId) ||
        (!tenantMatch && !userMatch && !roomMatch && !roomNameMatch)
      ) {
        return;
      }

      let score = sourceGroup.sourcePriority * 1000;
      if (roomMatch) {
        score += 300;
      }
      if (roomNameMatch) {
        score += 40;
      }
      if (tenantMatch) {
        score += 100;
      }
      if (userMatch) {
        score += 80;
      }

      candidates.push({
        score,
        tenant_name: candidateName
      });
    });
  });

  candidates.sort(function (left, right) {
    return right.score - left.score;
  });

  return {
    tenant_name: candidates.length > 0
      ? candidates[0].tenant_name
      : String(source.tenant_name || '').trim()
  };
}

function getLandlordArrearsByLineUid(
  lineUserId
) {
  const action =
    'landlord_arrears';

  try {
    lineUserId =
      String(
        lineUserId || ''
      ).trim();

    if (!lineUserId) {
      return {
        success: false,
        code:
          'MISSING_LINE_UID',
        message:
          '缺少 LINE UID',

        data: {
          landlord: null,
          summary: {
            arrears_count: 0,
            unpaid_total_amount: 0,
            auto_reminder_active_count: 0,
            reminded_bill_count: 0,
            reminder_total_count: 0,
            manual_follow_up_count: 0
          },
          arrears: []
        }
      };
    }

    /*
     * 先確認目前登入者是有效房東，
     * 並取得 landlord_id。
     */
    const homeResult =
      getLandlordHomeByLineUid(
        lineUserId
      );

    if (
      !homeResult ||
      homeResult.success !== true
    ) {
      return {
        success: false,
        code:
          homeResult &&
          homeResult.code
            ? homeResult.code
            : 'LANDLORD_NOT_FOUND',

        message:
          homeResult &&
          homeResult.message
            ? homeResult.message
            : '查無房東資料，請先完成身份綁定',

        data: {
          landlord: null,
          summary: {
            arrears_count: 0,
            unpaid_total_amount: 0,
            auto_reminder_active_count: 0,
            reminded_bill_count: 0,
            reminder_total_count: 0,
            manual_follow_up_count: 0
          },
          arrears: []
        }
      };
    }

    const landlord =
      homeResult.data || {};

    const landlordId =
      String(
        landlord.landlord_id || ''
      ).trim();

    if (!landlordId) {
      return {
        success: false,
        code:
          'MISSING_LANDLORD_ID',
        message:
          '房東資料缺少 landlord_id',

        data: {
          landlord: null,
          summary: {
            arrears_count: 0,
            unpaid_total_amount: 0,
            auto_reminder_active_count: 0,
            reminded_bill_count: 0,
            reminder_total_count: 0,
            manual_follow_up_count: 0
          },
          arrears: []
        }
      };
    }

    /*
     * V2_bills 才是付款狀態的正式來源。
     *
     * 房東確認已繳、撤銷已繳、V1 同步、
     * 自動催繳狀態，都直接更新這張表。
     */
    const billRows =
      getSheetObjects_(
        V2_SHEETS.bills
      );
    const landlordTenantRows =
      getSheetObjects_(
        V2_SHEETS.landlordTenantListView
      );
    const tenantRows =
      getSheetObjects_(
        V2_SHEETS.tenants
      );

    const arrears =
      billRows
        .filter(function (row) {
          const rowLandlordId =
            String(
              row.landlord_id || ''
            ).trim();

          return (
            rowLandlordId ===
              landlordId &&
            v2CanonicalBillIsOutstanding_(
              row
            )
          );
        })
        .map(function (row) {
          const tenantIdentity =
            v2ResolveLandlordArrearsTenantIdentity_(
              row,
              landlordId,
              landlordTenantRows,
              tenantRows
            );
          const daysOverdue =
            calculateV2ArrearsDaysOverdue_(
              row.due_date
            );

          const reminderCount =
            Math.max(
              0,
              Number(
                row.reminder_count || 0
              )
            );

          const lastReminderStage =
            Math.max(
              0,
              Number(
                row.last_reminder_stage || 0
              )
            );

          const manualFollowUpRequired =
            normalizeV2Boolean_(
              row.manual_follow_up_required
            );

          const reminderStatus =
            getV2ArrearsReminderStatus_(
              daysOverdue,
              reminderCount,
              lastReminderStage,
              manualFollowUpRequired
            );

          const nextReminderDay =
            getV2ArrearsNextReminderDay_(
              daysOverdue,
              lastReminderStage,
              manualFollowUpRequired
            );

          return {
            line_user_id:
              lineUserId,

            user_id:
              row.user_id || '',

            landlord_id:
              row.landlord_id || '',

            landlord_name:
              landlord.landlord_name ||
              '',

            tenant_id:
              row.tenant_id || '',

            tenant_name:
              tenantIdentity.tenant_name || '',

            room_id:
              row.room_id || '',

            room_name:
              row.room_name || '',

            bill_id:
              row.bill_id || '',

            bill_month:
              row.bill_month || '',

            due_date:
              row.due_date || '',

            total_amount:
              Number(
                row.total_amount || 0
              ),

            bill_status:
              row.bill_status || '',

            payment_status:
              v2CanonicalBillPaymentStatus_(
                row.payment_status
              ),

            sent_status:
              row.sent_status || '',

            days_overdue:
              daysOverdue,

            /*
             * 自動催繳狀態
             */
            reminder_count:
              reminderCount,

            last_reminder_at:
              row.last_reminder_at || '',

            last_reminder_stage:
              lastReminderStage,

            manual_follow_up_required:
              manualFollowUpRequired,

            manual_follow_up_at:
              row.manual_follow_up_at || '',

            reminder_status:
              reminderStatus,

            next_reminder_day:
              nextReminderDay,

            next_reminder_label:
              nextReminderDay > 0
                ? '逾期第 ' +
                  nextReminderDay +
                  ' 天'
                : '',

            account_status:
              landlord.account_status ||
              'active',

            updated_at:
              row.updated_at || ''
          };
        });

    /*
     * 先依繳款期限排序，
     * 同日期再依房號排序。
     */
    arrears.sort(
      function (a, b) {
        const dueA =
          normalizeV2ArrearsDateKey_(
            a.due_date
          );

        const dueB =
          normalizeV2ArrearsDateKey_(
            b.due_date
          );

        if (dueA !== dueB) {
          return dueA.localeCompare(
            dueB
          );
        }

        return String(
          a.room_name || ''
        ).localeCompare(
          String(
            b.room_name || ''
          ),
          'zh-TW',
          {
            numeric: true
          }
        );
      }
    );

    const unpaidTotalAmount =
      arrears.reduce(
        function (
          total,
          item
        ) {
          return (
            total +
            Number(
              item.total_amount ||
              0
            )
          );
        },
        0
      );

    const remindedBillCount =
      arrears.filter(
        function (item) {
          return (
            Number(
              item.reminder_count || 0
            ) > 0 ||
            Number(
              item.last_reminder_stage || 0
            ) > 0
          );
        }
      ).length;

    const reminderTotalCount =
      arrears.reduce(
        function (
          total,
          item
        ) {
          return (
            total +
            Number(
              item.reminder_count || 0
            )
          );
        },
        0
      );

    const manualFollowUpCount =
      arrears.filter(
        function (item) {
          return (
            item.manual_follow_up_required ===
            true
          );
        }
      ).length;

    const autoReminderActiveCount =
      arrears.filter(
        function (item) {
          return (
            item.manual_follow_up_required !==
              true &&
            Number(
              item.days_overdue || 0
            ) >= 2
          );
        }
      ).length;

    try {
      logLiffAccess_({
        lineUserId:
          lineUserId,

        userId:
          landlord.user_id || '',

        role:
          'landlord',

        action:
          action,

        targetId:
          landlordId,

        result:
          'success',

        errorMessage:
          '',

        notes:
          [
            'source=V2_bills',
            'arrears_count=' +
              arrears.length,
            'reminded_bill_count=' +
              remindedBillCount,
            'manual_follow_up_count=' +
              manualFollowUpCount
          ].join(', ')
      });
    } catch (logError) {
      // 存取紀錄失敗不影響查詢
    }

    return {
      success: true,
      code:
        'OK',
      message:
        '查詢成功',

      data: {
        landlord: {
          line_user_id:
            landlord.line_user_id ||
            lineUserId,

          user_id:
            landlord.user_id || '',

          landlord_id:
            landlordId,

          landlord_name:
            landlord.landlord_name ||
            '',

          room_count:
            Number(
              landlord.room_count ||
              0
            ),

          tenant_count:
            Number(
              landlord.tenant_count ||
              0
            ),

          account_status:
            landlord.account_status ||
            'active',

          updated_at:
            landlord.updated_at || ''
        },

        summary: {
          arrears_count:
            arrears.length,

          unpaid_total_amount:
            unpaidTotalAmount,

          /*
           * 自動催繳總覽
           */
          auto_reminder_active_count:
            autoReminderActiveCount,

          reminded_bill_count:
            remindedBillCount,

          reminder_total_count:
            reminderTotalCount,

          manual_follow_up_count:
            manualFollowUpCount,

          reminder_schedule:
            [2, 6, 15],

          data_source:
            'V2_bills',

          updated_at:
            new Date()
        },

        arrears:
          arrears
      }
    };

  } catch (error) {
    try {
      logLiffAccess_({
        lineUserId:
          lineUserId || '',

        userId:
          '',

        role:
          'landlord',

        action:
          action,

        targetId:
          '',

        result:
          'failed',

        errorMessage:
          error &&
          error.message
            ? error.message
            : String(error)
      });
    } catch (logError) {
      // 忽略紀錄錯誤
    }

    return {
      success: false,
      code:
        'SYSTEM_ERROR',

      message:
        '系統錯誤：' +
        (
          error &&
          error.message
            ? error.message
            : String(error)
        ),

      data: {
        landlord: null,

        summary: {
          arrears_count: 0,
          unpaid_total_amount: 0,
          auto_reminder_active_count: 0,
          reminded_bill_count: 0,
          reminder_total_count: 0,
          manual_follow_up_count: 0
        },

        arrears: []
      }
    };
  }
}


/**
 * 將試算表中的布林值、1、TRUE、是等格式統一轉成 Boolean。
 */
function normalizeV2Boolean_(
  value
) {
  if (value === true) {
    return true;
  }

  if (
    value === false ||
    value === null ||
    value === undefined ||
    value === ''
  ) {
    return false;
  }

  const text =
    String(
      value
    )
      .trim()
      .toLowerCase();

  return [
    'true',
    '1',
    'yes',
    'y',
    '是',
    '需要',
    'required'
  ].indexOf(text) !== -1;
}


/**
 * 依催繳紀錄判定欠款目前階段。
 */
function getV2ArrearsReminderStatus_(
  daysOverdue,
  reminderCount,
  lastReminderStage,
  manualFollowUpRequired
) {
  if (manualFollowUpRequired) {
    return 'manual_required';
  }

  if (
    Number(
      lastReminderStage || 0
    ) >= 15
  ) {
    return 'final_sent';
  }

  if (
    Number(
      lastReminderStage || 0
    ) >= 6
  ) {
    return 'second_sent';
  }

  if (
    Number(
      lastReminderStage || 0
    ) >= 2 ||
    Number(
      reminderCount || 0
    ) > 0
  ) {
    return 'first_sent';
  }

  if (
    Number(
      daysOverdue || 0
    ) >= 2
  ) {
    return 'scheduled';
  }

  return 'not_started';
}


/**
 * 計算下一個自動催繳階段。
 *
 * 規則：
 * - 逾期第 2 天
 * - 逾期第 6 天
 * - 逾期第 15 天
 * - 之後轉人工處理
 */
function getV2ArrearsNextReminderDay_(
  daysOverdue,
  lastReminderStage,
  manualFollowUpRequired
) {
  if (manualFollowUpRequired) {
    return 0;
  }

  const overdue =
    Number(
      daysOverdue || 0
    );

  const stage =
    Number(
      lastReminderStage || 0
    );

  if (stage >= 15) {
    return 0;
  }

  if (stage >= 6) {
    return 15;
  }

  if (stage >= 2) {
    return 6;
  }

  if (overdue < 2) {
    return 2;
  }

  if (overdue < 6) {
    return 6;
  }

  return 15;
}


/**
 * 將工作表日期轉成 yyyy-MM-dd。
 */
function normalizeV2ArrearsDateKey_(
  value
) {
  if (
    Object.prototype
      .toString
      .call(value) ===
      '[object Date]' &&
    !isNaN(value.getTime())
  ) {
    return Utilities.formatDate(
      value,
      'Asia/Taipei',
      'yyyy-MM-dd'
    );
  }

  const text =
    String(
      value || ''
    ).trim();

  if (!text) {
    return '9999-12-31';
  }

  /*
   * 支援：
   * 2026-07-10
   * 2026/07/10
   * 2026-07-09T16:00:00.000Z
   */
  const match =
    text.match(
      /^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})/
    );

  if (match) {
    return (
      match[1] +
      '-' +
      String(
        Number(match[2])
      ).padStart(
        2,
        '0'
      ) +
      '-' +
      String(
        Number(match[3])
      ).padStart(
        2,
        '0'
      )
    );
  }

  const parsed =
    new Date(text);

  if (
    !isNaN(
      parsed.getTime()
    )
  ) {
    return Utilities.formatDate(
      parsed,
      'Asia/Taipei',
      'yyyy-MM-dd'
    );
  }

  return '9999-12-31';
}


/**
 * 計算台北時區逾期天數。
 */
function calculateV2ArrearsDaysOverdue_(
  dueDateValue
) {
  const dueDateKey =
    normalizeV2ArrearsDateKey_(
      dueDateValue
    );

  if (
    dueDateKey ===
    '9999-12-31'
  ) {
    return 0;
  }

  const todayKey =
    Utilities.formatDate(
      new Date(),
      'Asia/Taipei',
      'yyyy-MM-dd'
    );

  const dueDate =
    new Date(
      dueDateKey +
      'T00:00:00+08:00'
    );

  const today =
    new Date(
      todayKey +
      'T00:00:00+08:00'
    );

  const days =
    Math.floor(
      (
        today.getTime() -
        dueDate.getTime()
      ) /
      86400000
    );

  return Math.max(
    0,
    days
  );
}


/**
 * 測試 603 是否已重新進入欠款資料。
 */
function testLandlordArrearsIncludes603() {
  const landlordLineUserId =
    getRequiredScriptProperty_('TEST_LANDLORD_LINE_UID');

  const result =
    getLandlordArrearsByLineUid(
      landlordLineUserId
    );

  const arrears =
    result &&
    result.data &&
    Array.isArray(
      result.data.arrears
    )
      ? result.data.arrears
      : [];

  const room603 =
    arrears.filter(
      function (item) {
        return (
          String(
            item.room_name ||
            ''
          ).trim() === '603'
        );
      }
    );

  Logger.log(
    JSON.stringify(
      {
        success:
          result.success,

        code:
          result.code,

        data_source:
          result.data &&
          result.data.summary
            ? result.data
                .summary
                .data_source
            : '',

        arrears_count:
          arrears.length,

        room_603_found:
          room603.length > 0,

        room_603:
          room603
      },
      null,
      2
    )
  );

  return result;
}


// ==================================================
// Landlord Tenants
// ==================================================

function getLandlordTenantsByLineUid(lineUserId) {
  const action = 'landlord_tenants';

  try {
    lineUserId = String(lineUserId || '').trim();

    if (!lineUserId) {
      logLiffAccess_({
        lineUserId: '',
        userId: '',
        role: 'landlord',
        action,
        targetId: '',
        result: 'failed',
        errorMessage: 'line_user_id is required'
      });

      return {
        success: false,
        code: 'MISSING_LINE_UID',
        message: '缺少 LINE UID',
        data: {
          landlord: null,
          summary: {},
          tenants: []
        }
      };
    }

    const homeResult = getLandlordHomeByLineUid(lineUserId);

    if (!homeResult || homeResult.success !== true) {
      logLiffAccess_({
        lineUserId,
        userId: '',
        role: 'landlord',
        action,
        targetId: '',
        result: 'failed',
        errorMessage: homeResult && homeResult.message ? homeResult.message : 'landlord not found'
      });

      return {
        success: false,
        code: homeResult && homeResult.code ? homeResult.code : 'LANDLORD_NOT_FOUND',
        message: homeResult && homeResult.message ? homeResult.message : '查無房東資料，請先完成身份綁定',
        data: {
          landlord: null,
          summary: {},
          tenants: []
        }
      };
    }

    const landlord = homeResult.data;
    const rows = getSheetObjects_(V2_SHEETS.landlordTenantListView);
    const contractRows = typeof contractRenewalHistoryBuildReadModel_ === 'function'
      ? getSheetObjects_(V2_SHEETS.contracts)
      : [];

    const tenants = rows
      .filter(row => String(row.line_user_id || '').trim() === lineUserId)
      .map(row => ({
        line_user_id: row.line_user_id,
        user_id: row.user_id,
        landlord_id: row.landlord_id,
        landlord_name: row.landlord_name,

        tenant_line_user_id: row.tenant_line_user_id,
        tenant_user_id: row.tenant_user_id,
        tenant_id: row.tenant_id,
        tenant_name: row.tenant_name,
        workspace_id: row.workspace_id,
        property_id: row.property_id,
        room_id: row.room_id,
        current_contract_id: row.current_contract_id,
        contract_end_date: row.contract_end_date || row.end_date || '',

        tenant_phone: row.tenant_phone,
        tenant_email: row.tenant_email,
        tenant_binding_status: row.tenant_binding_status,

        room_list: row.room_list,

        latest_bill_month: row.latest_bill_month,
        latest_due_date: row.latest_due_date,
        latest_total_amount: Number(row.latest_total_amount || 0),
        latest_payment_status: row.latest_payment_status,

        unpaid_bill_count: Number(row.unpaid_bill_count || 0),
        unpaid_total_amount: Number(row.unpaid_total_amount || 0),

        tenant_account_status: row.tenant_account_status,
        updated_at: row.updated_at,
        contract_history:
          landlordContractHistoryView_(
            contractRows,
            row,
            landlord
          )
      }));

    const tenantCount = tenants.length;

    const unpaidTenantCount = tenants.filter(item => {
      return (
        Number(item.unpaid_bill_count || 0) > 0 ||
        String(item.latest_payment_status || '').toLowerCase() === 'unpaid'
      );
    }).length;

    const paidTenantCount = tenants.filter(item => {
      return String(item.latest_payment_status || '').toLowerCase() === 'paid';
    }).length;

    const unpaidTotalAmount = tenants.reduce((sum, item) => {
      return sum + Number(item.unpaid_total_amount || 0);
    }, 0);

    const latestTotalAmount = tenants.reduce((sum, item) => {
      return sum + Number(item.latest_total_amount || 0);
    }, 0);

    logLiffAccess_({
      lineUserId,
      userId: landlord.user_id || '',
      role: 'landlord',
      action,
      targetId: landlord.landlord_id || '',
      result: 'success',
      errorMessage: '',
      notes: 'tenant_count=' + tenantCount
    });

    return {
      success: true,
      code: 'OK',
      message: '查詢成功',
      data: {
        landlord: {
          line_user_id: landlord.line_user_id,
          user_id: landlord.user_id,
          landlord_id: landlord.landlord_id,
          landlord_name: landlord.landlord_name,
          room_count: Number(landlord.room_count || 0),
          tenant_count: Number(landlord.tenant_count || 0),
          account_status: landlord.account_status,
          updated_at: landlord.updated_at
        },
        summary: {
          tenant_count: tenantCount,
          unpaid_tenant_count: unpaidTenantCount,
          paid_tenant_count: paidTenantCount,
          unpaid_total_amount: unpaidTotalAmount,
          latest_total_amount: latestTotalAmount
        },
        tenants
      }
    };

  } catch (error) {
    logLiffAccess_({
      lineUserId: lineUserId || '',
      userId: '',
      role: 'landlord',
      action,
      targetId: '',
      result: 'failed',
      errorMessage: error.message
    });

    return {
      success: false,
      code: 'SYSTEM_ERROR',
      message: '系統錯誤：' + error.message,
      data: {
        landlord: null,
        summary: {},
        tenants: []
      }
    };
  }
}


function landlordContractHistoryView_(contractRows, tenantRow, landlord) {
  if (typeof contractRenewalHistoryBuildReadModel_ !== 'function') return [];

  const tenantId = String(tenantRow.tenant_id || '').trim();
  const landlordId = String(tenantRow.landlord_id || (landlord && landlord.landlord_id) || '').trim();
  const workspaceId = String(tenantRow.workspace_id || (landlord && landlord.workspace_id) || '').trim();
  const roomId = String(tenantRow.room_id || '').trim();
  const rows = (Array.isArray(contractRows) ? contractRows : []).filter(function (row) {
    return String(row.tenant_id || '').trim() === tenantId &&
      (!landlordId || String(row.landlord_id || '').trim() === landlordId) &&
      (!workspaceId || String(row.workspace_id || '').trim() === workspaceId) &&
      (!roomId || !String(row.room_id || '').trim() || String(row.room_id || '').trim() === roomId);
  });
  if (!rows.length) return [];

  let current = rows.find(function (row) {
    return String(row.contract_id || '').trim() === String(tenantRow.current_contract_id || '').trim();
  });
  if (!current) {
    const activeRows = rows.filter(function (row) {
      return ['active', 'current', 'pending_tenant_signature', 'awaiting_tenant_signature'].indexOf(String(row.contract_status || row.status || '').trim().toLowerCase()) >= 0;
    });
    current = activeRows.sort(function (left, right) {
      return Number(right.renewal_sequence || 1) - Number(left.renewal_sequence || 1) ||
        String(right.end_date || right.contract_end_date || '').localeCompare(String(left.end_date || left.contract_end_date || ''));
    })[0] || rows[rows.length - 1];
  }

  return contractRenewalHistoryBuildReadModel_(rows, current).map(function (row) {
    return {
      contract_id: String(row.contract_id || '').trim(),
      contract_family_id: String(row.contract_family_id || '').trim(),
      renewal_sequence: Number(row.renewal_sequence || 1),
      property_id: String(row.property_id || '').trim(),
      property_name: String(row.property_name || '').trim(),
      room_id: String(row.room_id || '').trim(),
      room_name: String(row.room_name || '').trim(),
      previous_contract_id: String(row.previous_contract_id || row.renewed_from_contract_id || '').trim(),
      renewed_from_contract_id: String(row.renewed_from_contract_id || '').trim(),
      renewed_to_contract_id: String(row.renewed_to_contract_id || '').trim(),
      renewal_request_id: String(row.renewal_request_id || '').trim(),
      start_date: row.start_date || row.contract_start_date || '',
      end_date: row.end_date || row.contract_end_date || '',
      rent_amount: row.rent_amount,
      management_fee: row.management_fee,
      deposit_amount: row.deposit_amount,
      electricity_fee_rate: row.electricity_fee_rate,
      equipment_fee_rate: row.equipment_fee_rate,
      other_fixed_fee_amount: row.other_fixed_fee_amount,
      other_fixed_fee_note: String(row.other_fixed_fee_note || '').trim(),
      monthly_payment_day: row.monthly_payment_day,
      terms_snapshot_json: String(row.terms_snapshot_json || row.contract_terms_snapshot || '').trim(),
      special_offer_enabled: row.special_offer_enabled === undefined || row.special_offer_enabled === '' ? true : ['true', '1', 'yes', '是'].indexOf(String(row.special_offer_enabled).toLowerCase()) >= 0,
      special_offer_notice_days: Number(row.special_offer_notice_days || 30),
      special_offer_clause: String(row.special_offer_clause || '').trim(),
      contract_status: String(row.contract_status || row.status || '').trim(),
      effective_contract_status: contractRenewalHistoryEffectiveStatus_(row),
      signing_mode: String(row.signing_mode || '').trim(),
      contract_origin: String(row.contract_origin || '').trim(),
      identity_document_mode: String(row.identity_document_mode || '').trim(),
      tenant_signing_submission_status: String(row.tenant_signing_submission_status || '').trim(),
      tenant_signed_at: row.tenant_signed_at || '',
      tenant_signature_artifact_id: String(row.tenant_signature_artifact_id || '').trim(),
      checkout_status: String(row.checkout_status || '').trim(),
      checkout_source: String(row.checkout_source || '').trim(),
      checkout_requested_at: row.checkout_requested_at || '',
      checkout_completed_at: row.checkout_completed_at || '',
      checkout_move_out_date: row.checkout_move_out_date || '',
      checkout_note: String(row.checkout_note || '').trim(),
      checkout_idempotency_key: String(row.checkout_idempotency_key || '').trim(),
      terminated_at: row.terminated_at || '',
      read_only: true,
      is_current: row.is_current === true
    };
  });
}


function testGetLandlordTenantsByLineUid() {
  const ss = runtimeSpreadsheet_();
  const sheet = ss.getSheetByName(V2_SHEETS.landlordTenantListView);

  const testLineUserId = sheet.getRange('A2').getValue();
  const result = getLandlordTenantsByLineUid(testLineUserId);

  Logger.log(JSON.stringify(result, null, 2));
}


// ==================================================
// LINE Message Sending
// ==================================================

/**
 * 房東從 LIFF 傳 LINE 訊息給指定房客
 * v2_action=landlord_send_tenant_message
 */
function landlordSendTenantMessageByLineUid_(
  landlordLineUserId,
  tenantId,
  tenantUserId,
  messageType,
  messageText
) {
  let reminderLock = null;
  let reminderLockAcquired = false;

  try {
    landlordLineUserId = String(
      landlordLineUserId || ''
    ).trim();

    tenantId = String(
      tenantId || ''
    ).trim();

    tenantUserId = String(
      tenantUserId || ''
    ).trim();

    messageType = String(
      messageType || ''
    )
      .trim()
      .toLowerCase();

    messageText = String(
      messageText || ''
    ).trim();

    if (!landlordLineUserId) {
      return {
        success: false,
        code: 'MISSING_LANDLORD_LINE_UID',
        message: '缺少房東 LINE User ID'
      };
    }

    if (!tenantId && !tenantUserId) {
      return {
        success: false,
        code: 'MISSING_TENANT_ID',
        message: '缺少 tenant_id 或 tenant_user_id'
      };
    }

    const allowedMessageTypes = [
      'payment_reminder',
      'custom'
    ];

    if (
      allowedMessageTypes.indexOf(
        messageType
      ) === -1
    ) {
      return {
        success: false,
        code: 'INVALID_MESSAGE_TYPE',
        message: '缺少或不支援的訊息類型'
      };
    }

    if (messageText.length > 500) {
      return {
        success: false,
        code: 'MESSAGE_TOO_LONG',
        message: '自訂訊息最多 500 字'
      };
    }

    if (
      messageType === 'custom' &&
      !messageText
    ) {
      return {
        success: false,
        code: 'EMPTY_MESSAGE_TEXT',
        message: '請輸入要傳送的 LINE 訊息'
      };
    }

    const tenant =
      landlordMessageResolveTenant_(
        landlordLineUserId,
        tenantId,
        tenantUserId,
        new Date()
      );

    if (!tenant) {
      cmwebsLogLineMessage_({
        direction: 'outgoing',
        source: 'landlord_liff',
        landlord_line_user_id:
          landlordLineUserId,
        tenant_id: tenantId,
        tenant_user_id:
          tenantUserId,
        tenant_line_user_id: '',
        tenant_name: '',
        room_list: '',
        message_type:
          messageType,
        message_text:
          messageText,
        status: 'failed',
        note:
          'tenant not found under landlord'
      });

      return {
        success: false,
        code: 'TENANT_NOT_FOUND',
        message:
          '找不到此房東名下的房客資料'
      };
    }

    const tenantLineUserId =
      String(
        tenant.tenant_line_user_id ||
        ''
      ).trim();

    if (!tenantLineUserId) {
      cmwebsLogLineMessage_({
        direction: 'outgoing',
        source: 'landlord_liff',
        landlord_line_user_id:
          landlordLineUserId,
        tenant_line_user_id: '',
        tenant_id:
          tenant.tenant_id ||
          tenantId,
        tenant_user_id:
          tenant.tenant_user_id ||
          tenantUserId,
        tenant_name:
          tenant.tenant_name,
        room_list:
          tenant.room_list,
        message_type:
          messageType,
        message_text:
          messageText,
        status: 'failed',
        note:
          'tenant_line_user_id empty'
      });

      return {
        success: false,
        code:
          'TENANT_LINE_UID_EMPTY',
        message:
          '此房客尚未完成 LINE 綁定，無法推播 LINE 訊息'
      };
    }

    const bindingStatus =
      String(
        tenant.tenant_binding_status ||
        ''
      )
        .trim()
        .toLowerCase();

    if (
      bindingStatus &&
      bindingStatus !== 'bound' &&
      bindingStatus !==
        'checked_in' &&
      bindingStatus !== 'active'
    ) {
      cmwebsLogLineMessage_({
        direction: 'outgoing',
        source: 'landlord_liff',
        landlord_line_user_id:
          landlordLineUserId,
        tenant_line_user_id:
          tenantLineUserId,
        tenant_id:
          tenant.tenant_id ||
          tenantId,
        tenant_user_id:
          tenant.tenant_user_id ||
          tenantUserId,
        tenant_name:
          tenant.tenant_name,
        room_list:
          tenant.room_list,
        message_type:
          messageType,
        message_text:
          messageText,
        status: 'failed',
        note:
          'tenant binding status invalid: ' +
          bindingStatus
      });

      return {
        success: false,
        code: 'TENANT_NOT_BOUND',
        message:
          '此房客目前不是已綁定狀態，無法推播 LINE 訊息'
      };
    }

    const resolvedTenantId =
      String(
        tenant.tenant_id ||
        tenantId ||
        ''
      ).trim();

    const resolvedTenantUserId =
      String(
        tenant.tenant_user_id ||
        tenant.user_id ||
        tenantUserId ||
        ''
      ).trim();

    if (
      messageType ===
      'payment_reminder'
    ) {
      reminderLock =
        LockService.getScriptLock();

      reminderLockAcquired =
        reminderLock.tryLock(15000);

      if (!reminderLockAcquired) {
        return {
          success: false,
          code: 'REQUEST_BUSY',
          message:
            '系統正在處理另一筆催繳請求，請稍後再試'
        };
      }

      const unpaidBills =
        tenant.unpaid_bills;

      if (unpaidBills.length === 0) {
        logPaymentReminderBlocked_({
          landlordLineUserId,
          tenant,
          tenantLineUserId,
          code:
            'TENANT_HAS_NO_UNPAID_BILL',
          message:
            '此房客目前沒有未繳帳單，系統已阻止催繳'
        });

        return {
          success: false,
          code:
            'TENANT_HAS_NO_UNPAID_BILL',
          message:
            '此房客目前沒有未繳帳單，系統已阻止催繳'
        };
      }

      const overdueBills =
        tenant.overdue_bills;

      if (overdueBills.length === 0) {
        logPaymentReminderBlocked_({
          landlordLineUserId,
          tenant,
          tenantLineUserId,
          code: 'BILL_NOT_OVERDUE',
          message:
            '此房客的帳單尚未逾期，逾期第 ' +
            V2_PAYMENT_REMINDER_MIN_DAYS_OVERDUE +
            ' 天起才能發送催繳提醒'
        });

        return {
          success: false,
          code: 'BILL_NOT_OVERDUE',
          message:
            '此房客的帳單尚未逾期，逾期第 ' +
            V2_PAYMENT_REMINDER_MIN_DAYS_OVERDUE +
            ' 天起才能發送催繳提醒'
        };
      }

      if (
        hasPendingPaymentReportForTenant_(
          resolvedTenantId,
          resolvedTenantUserId,
          tenantLineUserId
        )
      ) {
        logPaymentReminderBlocked_({
          landlordLineUserId,
          tenant,
          tenantLineUserId,
          code:
            'PAYMENT_REPORT_PENDING',
          message:
            '此房客已有待確認付款回報，系統已暫停催繳'
        });

        return {
          success: false,
          code:
            'PAYMENT_REPORT_PENDING',
          message:
            '此房客已有待確認付款回報，系統已暫停催繳'
        };
      }

      if (
        hasPaymentReminderSentToday_(
          landlordLineUserId,
          resolvedTenantId,
          resolvedTenantUserId,
          tenantLineUserId
        )
      ) {
        logPaymentReminderBlocked_({
          landlordLineUserId,
          tenant,
          tenantLineUserId,
          code:
            'PAYMENT_REMINDER_ALREADY_SENT_TODAY',
          message:
            '此房客今天已成功發送過繳款提醒，系統已阻止重複發送'
        });

        return {
          success: false,
          code:
            'PAYMENT_REMINDER_ALREADY_SENT_TODAY',
          message:
            '此房客今天已成功發送過繳款提醒，系統已阻止重複發送'
        };
      }
    }

    const text =
      buildTenantLineMessage_(
        tenant,
        messageType,
        messageText
      );

    const pushResult =
      pushLineTextMessage_(
        tenantLineUserId,
        text,
        '',
        tenant.workspace_id
      );

    if (!pushResult.success) {
      cmwebsLogLineMessage_({
        direction: 'outgoing',
        source: 'landlord_liff',
        landlord_line_user_id:
          landlordLineUserId,
        tenant_line_user_id:
          tenantLineUserId,
        tenant_id:
          resolvedTenantId,
        tenant_user_id:
          resolvedTenantUserId,
        tenant_name:
          tenant.tenant_name,
        room_list:
          tenant.room_list,
        message_type:
          messageType,
        message_text: text,
        status: 'failed',
        note:
          pushResult.message ||
          'LINE push failed'
      });

      return pushResult;
    }

    cmwebsLogLineMessage_({
      direction: 'outgoing',
      source: 'landlord_liff',
      landlord_line_user_id:
        landlordLineUserId,
      tenant_line_user_id:
        tenantLineUserId,
      tenant_id:
        resolvedTenantId,
      tenant_user_id:
        resolvedTenantUserId,
      tenant_name:
        tenant.tenant_name,
      room_list:
        tenant.room_list,
      message_type:
        messageType,
      message_text: text,
      status: 'success',
      note: 'LINE message sent'
    });

    if (messageType === 'payment_reminder') {
      landlordMessageRecordManualReminder_(tenant.overdue_bills);
    }

    return {
      success: true,
      code: 'OK',
      message: 'LINE 訊息已送出',
      data: {
        tenant_id:
          resolvedTenantId,
        tenant_user_id:
          resolvedTenantUserId,
        tenant_name:
          tenant.tenant_name,
        tenant_line_user_id:
          tenantLineUserId,
        room_list:
          tenant.room_list,
        message_type:
          messageType
      }
    };

  } catch (err) {
    cmwebsLogLineMessage_({
      direction: 'outgoing',
      source: 'landlord_liff',
      landlord_line_user_id:
        landlordLineUserId,
      tenant_line_user_id: '',
      tenant_id:
        tenantId,
      tenant_user_id:
        tenantUserId,
      tenant_name: '',
      room_list: '',
      message_type:
        messageType,
      message_text:
        messageText,
      status: 'error',
      note:
        err && err.message
          ? err.message
          : String(err)
    });

    return {
      success: false,
      code: 'SYSTEM_ERROR',
      message:
        err && err.message
          ? err.message
          : String(err)
    };

  } finally {
    if (
      reminderLock &&
      reminderLockAcquired
    ) {
      try {
        reminderLock.releaseLock();
      } catch (error) {
        // 釋放鎖定失敗不影響主流程
      }
    }
  }
}


/**
 * 房東手動傳訊／催繳：從正式資料表找房客與未繳帳單。
 * 舊的 V2_landlord_tenant_list_view／V2_landlord_arrears_view 未持續更新，
 * 大部分舊房客不在表內，不能作為依據。
 * 房客歸屬：房客、帳單或租約任一筆的 landlord_id 屬於此房東。
 */
function landlordMessageResolveTenant_(
  landlordLineUserId,
  tenantId,
  tenantUserId,
  now
) {
  const text = function (value) {
    return String(value == null ? '' : value).trim();
  };

  const landlord = getSheetObjects_(V2_SHEETS.landlords).find(function (row) {
    return text(row.line_user_id || row.landlord_line_user_id) === landlordLineUserId;
  });

  if (!landlord || !text(landlord.landlord_id)) {
    return null;
  }

  const landlordId = text(landlord.landlord_id);

  const tenantRow = getSheetObjects_(V2_SHEETS.tenants).find(function (row) {
    return (
      (tenantId && text(row.tenant_id) === tenantId) ||
      (tenantUserId && text(row.tenant_user_id || row.user_id) === tenantUserId)
    );
  });

  if (!tenantRow) {
    return null;
  }

  const resolvedTenantId = text(tenantRow.tenant_id);
  const resolvedTenantUserId = text(tenantRow.tenant_user_id || tenantRow.user_id);
  const belongsToTenant = function (row) {
    return (
      (resolvedTenantId && text(row.tenant_id) === resolvedTenantId) ||
      (resolvedTenantUserId && text(row.tenant_user_id || row.user_id) === resolvedTenantUserId)
    );
  };

  // Sheets 會把 bill_month 讀成 Date；統一成 yyyy-MM，避免訊息出現「Sun Nov 01 2026 …」
  const billMonth = function (value) {
    return Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())
      ? Utilities.formatDate(value, V2_TIMEZONE, 'yyyy-MM')
      : text(value);
  };

  const bills = getSheetObjects_(V2_SHEETS.bills).filter(function (row) {
    return text(row.landlord_id) === landlordId && belongsToTenant(row);
  }).map(function (row) {
    return Object.assign({}, row, { bill_month: billMonth(row.bill_month) });
  });

  const ownsTenant =
    text(tenantRow.landlord_id) === landlordId ||
    bills.length > 0 ||
    getSheetObjects_(V2_SHEETS.contracts).some(function (row) {
      return text(row.landlord_id) === landlordId && belongsToTenant(row);
    });

  if (!ownsTenant) {
    return null;
  }

  const unpaidBills = bills.filter(function (row) {
    return (
      autoReminderNormalizePaymentStatus_(row.payment_status) === 'unpaid' &&
      autoReminderNormalizeBillStatus_(row.bill_status) === 'issued'
    );
  });

  const overdueBills = unpaidBills.filter(function (row) {
    return autoReminderDaysOverdue_(row.due_date, now, V2_TIMEZONE) >=
      V2_PAYMENT_REMINDER_MIN_DAYS_OVERDUE;
  });

  const byMonthDesc = function (a, b) {
    return b.bill_month < a.bill_month ? -1 : b.bill_month > a.bill_month ? 1 : 0;
  };
  const latestBill = (unpaidBills.length ? unpaidBills : bills).slice().sort(byMonthDesc)[0] || {};
  const rooms = [];
  (unpaidBills.length ? unpaidBills : [latestBill]).forEach(function (row) {
    const room = text(row.room_name);
    if (room && rooms.indexOf(room) === -1) rooms.push(room);
  });

  return {
    tenant_id: resolvedTenantId,
    tenant_user_id: resolvedTenantUserId,
    tenant_line_user_id: text(tenantRow.tenant_line_user_id || tenantRow.line_user_id),
    tenant_name: text(tenantRow.tenant_name || tenantRow.name),
    tenant_binding_status: text(tenantRow.tenant_binding_status || tenantRow.binding_status),
    landlord_id: landlordId,
    landlord_name: text(landlord.landlord_name),
    room_list: rooms.join('、'),
    latest_bill_month: text(latestBill.bill_month),
    latest_due_date: latestBill.due_date || '',
    latest_total_amount: Number(latestBill.total_amount || 0),
    latest_payment_status: text(latestBill.payment_status),
    unpaid_total_amount: unpaidBills.reduce(function (sum, row) {
      return sum + Number(row.total_amount || 0);
    }, 0),
    unpaid_bills: unpaidBills,
    overdue_bills: overdueBills
  };
}


/**
 * 手動催繳成功後，把逾期帳單的 reminder_count +1、更新 last_reminder_at，
 * 讓欠款頁「已成功催繳」包含手動催繳。不動 last_reminder_stage，自動催繳階段照舊。
 * 寫入失敗不影響已送出的訊息。
 */
function landlordMessageRecordManualReminder_(overdueBills) {
  try {
    const billIds = {};
    (overdueBills || []).forEach(function (row) {
      const id = String(row.bill_id || '').trim();
      if (id) billIds[id] = true;
    });
    if (!Object.keys(billIds).length) return;

    const sheet = runtimeSpreadsheet_().getSheetByName(V2_SHEETS.bills);
    if (!sheet || sheet.getLastRow() < 2) return;

    const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
      .map(function (header) { return String(header || '').trim(); });
    const idColumn = headers.indexOf('bill_id') + 1;
    const countColumn = headers.indexOf('reminder_count') + 1;
    const atColumn = headers.indexOf('last_reminder_at') + 1;
    if (!idColumn || !countColumn) return;

    const ids = sheet.getRange(2, idColumn, sheet.getLastRow() - 1, 1).getValues();
    const now = new Date();
    ids.forEach(function (cell, index) {
      if (!billIds[String(cell[0] || '').trim()]) return;
      const row = index + 2;
      const countCell = sheet.getRange(row, countColumn);
      countCell.setValue((Number(countCell.getValue()) || 0) + 1);
      if (atColumn) sheet.getRange(row, atColumn).setValue(now);
    });
  } catch (err) {
    console.warn('manual reminder tracking failed: ' + (err && err.message ? err.message : err));
  }
}


/**
 * 檢查房客是否已有待確認付款回報
 */
function hasPendingPaymentReportForTenant_(
  tenantId,
  tenantUserId,
  tenantLineUserId
) {
  tenantId = String(
    tenantId || ''
  ).trim();

  tenantUserId = String(
    tenantUserId || ''
  ).trim();

  tenantLineUserId = String(
    tenantLineUserId || ''
  ).trim();

  const ss =
    runtimeSpreadsheet_();

  const sheet =
    ss.getSheetByName(
      V2_SHEETS.paymentReports
    );

  if (
    !sheet ||
    sheet.getLastRow() < 2
  ) {
    return false;
  }

  const rows = getSheetObjects_(
    V2_SHEETS.paymentReports
  );

  return rows.some(row => {
    const status =
      String(
        row.status || ''
      )
        .trim()
        .toLowerCase();

    if (status !== 'pending') {
      return false;
    }

    return (
      (
        tenantId &&
        String(
          row.tenant_id || ''
        ).trim() === tenantId
      ) ||
      (
        tenantUserId &&
        String(
          row.tenant_user_id ||
          ''
        ).trim() ===
          tenantUserId
      ) ||
      (
        tenantLineUserId &&
        String(
          row.tenant_line_user_id ||
          ''
        ).trim() ===
          tenantLineUserId
      )
    );
  });
}


/**
 * 檢查同一房東、同一房客今天是否已成功發送催繳
 */
function hasPaymentReminderSentToday_(
  landlordLineUserId,
  tenantId,
  tenantUserId,
  tenantLineUserId
) {
  landlordLineUserId = String(
    landlordLineUserId || ''
  ).trim();

  tenantId = String(
    tenantId || ''
  ).trim();

  tenantUserId = String(
    tenantUserId || ''
  ).trim();

  tenantLineUserId = String(
    tenantLineUserId || ''
  ).trim();

  const ss =
    runtimeSpreadsheet_();

  const sheet =
    ss.getSheetByName(
      V2_SHEETS.lineMessageLogs
    );

  if (
    !sheet ||
    sheet.getLastRow() < 2
  ) {
    return false;
  }

  const rows = getSheetObjects_(
    V2_SHEETS.lineMessageLogs
  );

  const today =
    Utilities.formatDate(
      new Date(),
      V2_TIMEZONE,
      'yyyy-MM-dd'
    );

  return rows.some(row => {
    const rowMessageType =
      String(
        row.message_type || ''
      )
        .trim()
        .toLowerCase();

    const rowStatus =
      String(
        row.status || ''
      )
        .trim()
        .toLowerCase();

    const rowDirection =
      String(
        row.direction || ''
      )
        .trim()
        .toLowerCase();

    if (
      rowMessageType !==
        'payment_reminder' ||
      rowStatus !== 'success' ||
      (
        rowDirection &&
        rowDirection !== 'outgoing'
      )
    ) {
      return false;
    }

    const rowLandlordLineUserId =
      String(
        row.landlord_line_user_id ||
        ''
      ).trim();

    if (
      landlordLineUserId &&
      rowLandlordLineUserId !==
        landlordLineUserId
    ) {
      return false;
    }

    const sameTenant =
      (
        tenantId &&
        String(
          row.tenant_id || ''
        ).trim() === tenantId
      ) ||
      (
        tenantUserId &&
        String(
          row.tenant_user_id || ''
        ).trim() ===
          tenantUserId
      ) ||
      (
        tenantLineUserId &&
        String(
          row.tenant_line_user_id ||
          ''
        ).trim() ===
          tenantLineUserId
      );

    if (!sameTenant) {
      return false;
    }

    return (
      getDateKey_(
        row.created_at
      ) === today
    );
  });
}


/**
 * 將日期轉成 yyyy-MM-dd，兼容日期物件與試算表文字
 */
function getDateKey_(value) {
  if (!value) {
    return '';
  }

  if (
    Object.prototype.toString.call(
      value
    ) === '[object Date]' &&
    !isNaN(value.getTime())
  ) {
    return Utilities.formatDate(
      value,
      V2_TIMEZONE,
      'yyyy-MM-dd'
    );
  }

  const parsedDate =
    new Date(value);

  if (
    !isNaN(
      parsedDate.getTime()
    )
  ) {
    return Utilities.formatDate(
      parsedDate,
      V2_TIMEZONE,
      'yyyy-MM-dd'
    );
  }

  const match =
    String(value).match(
      /(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/
    );

  if (!match) {
    return '';
  }

  return (
    match[1] +
    '-' +
    String(
      Number(match[2])
    ).padStart(2, '0') +
    '-' +
    String(
      Number(match[3])
    ).padStart(2, '0')
  );
}


/**
 * 記錄被後端阻止的催繳請求
 */
function logPaymentReminderBlocked_(
  data
) {
  try {
    const tenant =
      data.tenant || {};

    cmwebsLogLineMessage_({
      direction: 'outgoing',
      source: 'landlord_liff',
      landlord_line_user_id:
        data.landlordLineUserId ||
        '',
      tenant_line_user_id:
        data.tenantLineUserId ||
        '',
      tenant_id:
        tenant.tenant_id ||
        '',
      tenant_user_id:
        tenant.tenant_user_id ||
        tenant.user_id ||
        '',
      tenant_name:
        tenant.tenant_name ||
        '',
      room_list:
        tenant.room_list ||
        '',
      message_type:
        'payment_reminder',
      message_text: '',
      status: 'blocked',
      note:
        String(
          data.code || ''
        ) +
        '｜' +
        String(
          data.message || ''
        )
    });

  } catch (error) {
    // 紀錄失敗不影響主流程
  }
}


/**
 * 建立要傳給房客的 LINE 文字訊息
 */
function buildTenantLineMessage_(tenant, messageType, messageText) {
  const tenantName = tenant.tenant_name || '房客';
  const landlordName = tenant.landlord_name || '房東';
  const roomList = tenant.room_list || '-';
  const billMonth = tenant.latest_bill_month || '-';
  const dueDate = formatDateForLine_(tenant.latest_due_date);
  const unpaidAmount = Number(tenant.unpaid_total_amount || 0);
  const latestAmount = Number(tenant.latest_total_amount || 0);
  const paymentStatus = String(tenant.latest_payment_status || '').toLowerCase();

  const amount = paymentStatus === 'paid' ? latestAmount : unpaidAmount;

  if (messageType === 'custom') {
    return [
      '【CMWebs 租屋通知】',
      '',
      tenantName + ' 您好：',
      '',
      messageText,
      '',
      '房號：' + roomList,
      '',
      '此訊息由 ' + landlordName + ' 透過 CMWebs 租屋管理系統發送。'
    ].join('\n');
  }

  if (messageType === 'payment_reminder') {
    return [
      '【CMWebs 租屋繳費提醒】',
      '',
      tenantName + ' 您好：',
      '',
      '這裡是 ' + landlordName + ' 的租屋管理系統提醒。',
      '您目前有租屋帳款尚未完成繳款。',
      '',
      '房號：' + roomList,
      '帳單月份：' + billMonth,
      '繳款期限：' + dueDate,
      '未繳金額：NT$ ' + Math.round(amount).toLocaleString('zh-TW'),
      '',
      '若您已完成繳款，請忽略此訊息或與房東確認。',
      '謝謝您。'
    ].join('\n');
  }

  return [
    '【CMWebs 租屋通知】',
    '',
    tenantName + ' 您好：',
    '',
    '這裡是 ' + landlordName + ' 的租屋管理系統通知。',
    '',
    '房號：' + roomList,
    '',
    '請您查看租屋相關資訊，謝謝。'
  ].join('\n');
}


/**
 * 呼叫 LINE Messaging API Push Message
 */
/**
 * V3 LINE send entry. Every LINE push goes through here with its Workspace.
 * Only Workspaces listed in CMWEBS_LINE_WORKER_WORKSPACES send through the
 * Worker with their own channel; all others keep the existing token.
 */
let LINE_WORKER_ROUTE_CONFIG_ = null;

function lineWorkerRouteConfig_() {
  if (LINE_WORKER_ROUTE_CONFIG_) return LINE_WORKER_ROUTE_CONFIG_;
  const properties = PropertiesService.getScriptProperties();
  LINE_WORKER_ROUTE_CONFIG_ = {
    url: String(properties.getProperty('READ_REPLICA_URL') || '').trim().replace(/\/$/, ''),
    secret: properties.getProperty('LINE_REGISTRY_SIGNING_SECRET') || '',
    workspaces: String(properties.getProperty('CMWEBS_LINE_WORKER_WORKSPACES') || '')
      .split(',')
      .map(function (value) { return value.trim(); })
      .filter(Boolean)
  };
  return LINE_WORKER_ROUTE_CONFIG_;
}

// Rows from before Workspaces existed carry no workspace_id. They belong to
// the Workspace that took the existing CMWebs Login channel as its own
// (修改單 D), so once it has moved they send through its OA too.
function lineSendRoute_(workspaceId) {
  let id = String(workspaceId || '').trim();
  if (!id && lineWorkerRouteConfig_().workspaces.length && typeof lineLegacyHomeWorkspace_ === 'function') {
    id = lineLegacyHomeWorkspace_();
  }
  return {
    transport: id && lineWorkerRouteConfig_().workspaces.indexOf(id) >= 0 ? 'worker' : 'legacy',
    workspace_id: id
  };
}

// Signed the same way as the read replica sync; the Worker checks the
// timestamp, nonce and HMAC before it reads the body.
function lineWorkerSignedRequest_(path, fields) {
  const config = lineWorkerRouteConfig_();
  if (!config.url || !config.secret) throw new Error('LINE_WORKER_ROUTE_NOT_CONFIGURED');
  const body = JSON.stringify(fields);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = Utilities.getUuid();
  return {
    url: config.url + path,
    method: 'post',
    contentType: 'application/json',
    headers: {
      'X-CMWebs-Timestamp': timestamp,
      'X-CMWebs-Nonce': nonce,
      'X-CMWebs-Signature': readReplicaHex_(Utilities.computeHmacSha256Signature(
        timestamp + '\n' + nonce + '\n' + body, config.secret, Utilities.Charset.UTF_8))
    },
    payload: body,
    muteHttpExceptions: true,
    followRedirects: false
  };
}

function lineBuildWorkerPushRequest_(workspaceId, toLineUserId, text, retryKey) {
  const fields = { workspace_id: workspaceId, to: toLineUserId, text: text };
  if (retryKey) fields.retry_key = retryKey;
  return lineWorkerSignedRequest_('/internal/line-send', fields);
}

function lineBuildPushRequest_(workspaceId, token, toLineUserId, text, retryKey) {
  const route = lineSendRoute_(workspaceId);
  if (route.transport === 'worker') {
    return lineBuildWorkerPushRequest_(route.workspace_id, toLineUserId, text, retryKey);
  }
  const headers = { Authorization: 'Bearer ' + token };
  if (retryKey) headers['X-Line-Retry-Key'] = retryKey;
  return {
    url: 'https://api.line.me/v2/bot/message/push',
    method: 'post',
    contentType: 'application/json',
    headers: headers,
    payload: JSON.stringify({
      to: toLineUserId,
      messages: [
        {
          type: 'text',
          text: text
        }
      ]
    }),
    muteHttpExceptions: true
  };
}

function pushLineTextMessage_(toLineUserId, text, retryKey, workspaceId) {
  const token = PropertiesService
    .getScriptProperties()
    .getProperty('LINE_CHANNEL_ACCESS_TOKEN');

  if (!token && lineSendRoute_(workspaceId).transport === 'legacy') {
    return {
      success: false,
      code: 'LINE_TOKEN_NOT_SET',
      message: '尚未設定 LINE_CHANNEL_ACCESS_TOKEN'
    };
  }

  let request;
  try {
    request = lineBuildPushRequest_(workspaceId, token, toLineUserId, text, retryKey);
  } catch (error) {
    return {
      success: false,
      code: 'LINE_WORKER_ROUTE_NOT_CONFIGURED',
      message: '此 Workspace 的 LINE 發送尚未設定完成'
    };
  }
  const res = UrlFetchApp.fetch(request.url, request);

  const statusCode = res.getResponseCode();
  const body = res.getContentText();

  if ((statusCode >= 200 && statusCode < 300) || (retryKey && statusCode === 409)) {
    return {
      success: true,
      code: 'OK',
      message: 'LINE push message success'
    };
  }

  return {
    success: false,
    code: retryKey && statusCode >= 400 && statusCode < 500 ? 'LINE_PUSH_PERMANENT' : 'LINE_PUSH_FAILED',
    message: 'LINE push message failed: HTTP ' + statusCode + (retryKey ? '' : ' / ' + body)
  };
}


// ==================================================
// LINE Message Logs / Webhook Incoming
// ==================================================

/**
 * 房東查詢 LINE 訊息發送與回覆紀錄
 * v2_action=landlord_line_logs
 */
function getLandlordLineLogsByLineUid(lineUserId, tenantId, tenantUserId) {
  const action = 'landlord_line_logs';

  try {
    lineUserId = String(lineUserId || '').trim();
    tenantId = String(tenantId || '').trim();
    tenantUserId = String(tenantUserId || '').trim();

    if (!lineUserId) {
      logLiffAccess_({
        lineUserId: '',
        userId: '',
        role: 'landlord',
        action,
        targetId: '',
        result: 'failed',
        errorMessage: 'line_user_id is required'
      });

      return {
        success: false,
        code: 'MISSING_LINE_UID',
        message: '缺少 LINE UID',
        data: {
          logs: []
        }
      };
    }

    const ss = runtimeSpreadsheet_();
    const sheet = ss.getSheetByName(V2_SHEETS.lineMessageLogs);

    if (!sheet) {
      return {
        success: true,
        code: 'OK',
        message: '目前沒有 LINE 訊息紀錄',
        data: {
          logs: []
        }
      };
    }

    const rows = getSheetObjects_(V2_SHEETS.lineMessageLogs);

    let logs = rows.filter(row => {
      const rowLandlordLineUserId = String(row.landlord_line_user_id || '').trim();
      const rowTenantId = String(row.tenant_id || '').trim();
      const rowTenantUserId = String(row.tenant_user_id || '').trim();

      if (rowLandlordLineUserId !== lineUserId) {
        return false;
      }

      if (tenantId && rowTenantId !== tenantId) {
        return false;
      }

      if (tenantUserId && rowTenantUserId !== tenantUserId) {
        return false;
      }

      return true;
    });

    logs = logs
      .map(row => ({
        created_at: row.created_at,
        direction: row.direction,
        source: row.source,
        line_message_id: row.line_message_id,
        reply_token: row.reply_token,

        landlord_line_user_id: row.landlord_line_user_id,
        tenant_line_user_id: row.tenant_line_user_id,
        tenant_id: row.tenant_id,
        tenant_user_id: row.tenant_user_id,
        tenant_name: row.tenant_name,
        room_list: row.room_list,

        message_type: row.message_type,
        message_text: row.message_text,
        status: row.status,
        note: row.note
      }))
      .sort((a, b) => {
        const da = new Date(a.created_at).getTime();
        const db = new Date(b.created_at).getTime();

        if (isNaN(da) && isNaN(db)) return 0;
        if (isNaN(da)) return 1;
        if (isNaN(db)) return -1;

        return db - da;
      });

    logLiffAccess_({
      lineUserId,
      userId: '',
      role: 'landlord',
      action,
      targetId: tenantId || tenantUserId || '',
      result: 'success',
      errorMessage: '',
      notes: 'line_logs_count=' + logs.length
    });

    return {
      success: true,
      code: 'OK',
      message: '查詢成功',
      data: {
        logs
      }
    };

  } catch (error) {
    logLiffAccess_({
      lineUserId: lineUserId || '',
      userId: '',
      role: 'landlord',
      action,
      targetId: tenantId || tenantUserId || '',
      result: 'failed',
      errorMessage: error.message
    });

    return {
      success: false,
      code: 'SYSTEM_ERROR',
      message: '系統錯誤：' + error.message,
      data: {
        logs: []
      }
    };
  }
}


/**
 * LINE Webhook 主處理函式
 * doPost(e) 會呼叫這個函式
 */
function handleLineWebhook_(postBody) {
  try {
    const bodyText = String(postBody || '').trim();

    if (!bodyText) {
      return {
        success: true,
        code: 'EMPTY_BODY',
        message: 'Webhook body empty'
      };
    }

    const body = JSON.parse(bodyText);
    const events = Array.isArray(body.events) ? body.events : [];

    if (events.length === 0) {
      return {
        success: true,
        code: 'NO_EVENTS',
        message: 'No webhook events'
      };
    }

    let processed = 0;
    let skipped = 0;
    let errors = 0;

    events.forEach(event => {
      const result = processLineWebhookEvent_(event);

      if (result && result.success === true && result.processed === true) {
        processed++;
      } else if (result && result.skipped === true) {
        skipped++;
      } else {
        errors++;
      }
    });

    return {
      success: true,
      code: 'OK',
      message: 'LINE webhook processed',
      data: {
        total: events.length,
        processed,
        skipped,
        errors
      }
    };

  } catch (err) {
    cmwebsLogLineMessage_({
      direction: 'incoming',
      source: 'line_webhook',
      line_message_id: '',
      reply_token: '',
      landlord_line_user_id: '',
      tenant_line_user_id: '',
      tenant_id: '',
      tenant_user_id: '',
      tenant_name: '',
      room_list: '',
      message_type: 'webhook_error',
      message_text: '',
      status: 'error',
      note: err && err.message ? err.message : String(err)
    });

    return {
      success: false,
      code: 'WEBHOOK_ERROR',
      message: err && err.message ? err.message : String(err)
    };
  }
}


/**
 * 處理單一 LINE webhook event
 */
function processLineWebhookEvent_(event, findTenant) {
  try {
    if (!event) {
      return {
        success: true,
        skipped: true,
        reason: 'empty event'
      };
    }

    const eventType = String(event.type || '');
    const source = event.source || {};
    const tenantLineUserId = String(source.userId || '').trim();
    const replyToken = String(event.replyToken || '').trim();

    if (!tenantLineUserId) {
      return {
        success: true,
        skipped: true,
        reason: 'source.userId empty'
      };
    }

    const tenant = (findTenant || findTenantByTenantLineUserId_)(tenantLineUserId);

    // 只先處理使用者傳來的 message event
    if (eventType !== 'message') {
      cmwebsLogLineMessage_({
        direction: 'incoming',
        source: 'line_webhook',
        line_message_id: '',
        reply_token: replyToken,

        landlord_line_user_id: tenant ? tenant.line_user_id : '',
        tenant_line_user_id: tenantLineUserId,
        tenant_id: tenant ? tenant.tenant_id : '',
        tenant_user_id: tenant ? tenant.tenant_user_id : '',
        tenant_name: tenant ? tenant.tenant_name : '',
        room_list: tenant ? tenant.room_list : '',

        message_type: 'event_' + eventType,
        message_text: '',
        status: tenant ? 'received' : 'unmatched',
        note: tenant ? 'non-message event received' : 'tenant not found by tenant_line_user_id'
      });

      return {
        success: true,
        processed: true,
        reason: 'non-message event logged'
      };
    }

    const message = event.message || {};
    const lineMessageId = String(message.id || '').trim();
    const lineMessageType = String(message.type || '').trim();

    if (lineMessageId && isLineMessageAlreadyLogged_(lineMessageId, 'incoming')) {
      return {
        success: true,
        skipped: true,
        reason: 'duplicate message id'
      };
    }

    let messageText = '';

    if (lineMessageType === 'text') {
      messageText = String(message.text || '');
    } else {
      messageText = '[非文字訊息：' + lineMessageType + ']';
    }

    cmwebsLogLineMessage_({
      direction: 'incoming',
      source: 'tenant_line',
      line_message_id: lineMessageId,
      reply_token: replyToken,

      landlord_line_user_id: tenant ? tenant.line_user_id : '',
      tenant_line_user_id: tenantLineUserId,
      tenant_id: tenant ? tenant.tenant_id : '',
      tenant_user_id: tenant ? tenant.tenant_user_id : '',
      tenant_name: tenant ? tenant.tenant_name : '',
      room_list: tenant ? tenant.room_list : '',

      message_type: lineMessageType === 'text' ? 'incoming_text' : 'incoming_' + lineMessageType,
      message_text: messageText,
      status: tenant ? 'received' : 'unmatched',
      note: tenant ? 'tenant message received' : 'tenant not found by tenant_line_user_id'
    });

    return {
      success: true,
      processed: true
    };

  } catch (err) {
    cmwebsLogLineMessage_({
      direction: 'incoming',
      source: 'line_webhook',
      line_message_id: '',
      reply_token: '',
      landlord_line_user_id: '',
      tenant_line_user_id: '',
      tenant_id: '',
      tenant_user_id: '',
      tenant_name: '',
      room_list: '',
      message_type: 'event_error',
      message_text: '',
      status: 'error',
      note: err && err.message ? err.message : String(err)
    });

    return {
      success: false,
      error: err && err.message ? err.message : String(err)
    };
  }
}


/**
 * 用房客 LINE UID 反查房客資料
 */
function findTenantByTenantLineUserId_(tenantLineUserId) {
  tenantLineUserId = String(tenantLineUserId || '').trim();

  if (!tenantLineUserId) {
    return null;
  }

  const rows = getSheetObjects_(V2_SHEETS.landlordTenantListView);

  return rows.find(row => {
    return String(row.tenant_line_user_id || '').trim() === tenantLineUserId;
  }) || null;
}


/**
 * 避免 LINE webhook redelivery 重複寫入同一則訊息
 */
function isLineMessageAlreadyLogged_(lineMessageId, direction) {
  lineMessageId = String(lineMessageId || '').trim();
  direction = String(direction || '').trim();

  if (!lineMessageId) {
    return false;
  }

  const ss = runtimeSpreadsheet_();
  const sheet = ss.getSheetByName(V2_SHEETS.lineMessageLogs);

  if (!sheet) {
    return false;
  }

  const rows = getSheetObjects_(V2_SHEETS.lineMessageLogs);

  return rows.some(row => {
    return (
      String(row.line_message_id || '').trim() === lineMessageId &&
      String(row.direction || '').trim() === direction
    );
  });
}


/**
 * LINE 訊息紀錄
 * 若沒有 V2_line_message_logs，會自動建立
 * 若舊表缺欄位，會自動補欄位
 */
function cmwebsLogLineMessage_(data) {
  try {
    const sheet = ensureLineMessageLogSheet_();
    const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
      .map(header => String(header || '').trim());

    const rowObj = {
      created_at: new Date(),

      direction: data.direction || 'outgoing',
      source: data.source || 'landlord_liff',
      line_message_id: data.line_message_id || '',
      reply_token: data.reply_token || '',

      landlord_line_user_id: data.landlord_line_user_id || '',
      tenant_line_user_id: data.tenant_line_user_id || '',
      tenant_id: data.tenant_id || '',
      tenant_user_id: data.tenant_user_id || '',
      tenant_name: data.tenant_name || '',
      room_list: data.room_list || '',

      message_type: data.message_type || '',
      message_text: data.message_text || '',
      status: data.status || '',
      note: data.note || ''
    };

    const row = headers.map(header => rowObj[header] !== undefined ? rowObj[header] : '');

    sheet.appendRow(row);

  } catch (err) {
    // log 失敗不能影響主流程
  }
}


/**
 * 確保 V2_line_message_logs 存在，且欄位完整
 */
function ensureLineMessageLogSheet_() {
  const ss = runtimeSpreadsheet_();
  let sheet = ss.getSheetByName(V2_SHEETS.lineMessageLogs);

  const requiredHeaders = [
    'created_at',

    'direction',
    'source',
    'line_message_id',
    'reply_token',

    'landlord_line_user_id',
    'tenant_line_user_id',
    'tenant_id',
    'tenant_user_id',
    'tenant_name',
    'room_list',

    'message_type',
    'message_text',
    'status',
    'note'
  ];

  if (!sheet) {
    sheet = ss.insertSheet(V2_SHEETS.lineMessageLogs);
    sheet.appendRow(requiredHeaders);
    return sheet;
  }

  const lastColumn = Math.max(sheet.getLastColumn(), 1);
  const currentHeaders = sheet.getRange(1, 1, 1, lastColumn).getValues()[0]
    .map(header => String(header || '').trim());

  if (currentHeaders.every(header => header === '')) {
    sheet.getRange(1, 1, 1, requiredHeaders.length).setValues([requiredHeaders]);
    return sheet;
  }

  requiredHeaders.forEach(header => {
    if (currentHeaders.indexOf(header) === -1) {
      const newCol = sheet.getLastColumn() + 1;
      sheet.getRange(1, newCol).setValue(header);
      currentHeaders.push(header);
    }
  });

  return sheet;
}


/**
 * 測試：手動模擬一筆 LINE 文字訊息 webhook
 */
function testHandleLineWebhook() {
  const sample = {
    events: [
      {
        type: 'message',
        replyToken: 'TEST_REPLY_TOKEN',
        source: {
          type: 'user',
          userId: '請換成某位房客的 tenant_line_user_id'
        },
        message: {
          id: 'TEST-MSG-' + new Date().getTime(),
          type: 'text',
          text: '這是房客測試回覆'
        }
      }
    ]
  };

  const result = handleLineWebhook_(JSON.stringify(sample));

  Logger.log(JSON.stringify(result, null, 2));
}


// ==================================================
// Output Helpers
// ==================================================

function jsonOutput_(obj, callback) {
  const json = JSON.stringify(obj);
  const cb = String(callback || '').trim();

  runtimeSnapshotFinish_();

  if (cb !== '') {
    return ContentService
      .createTextOutput(cb + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }

  return ContentService
    .createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
}


function htmlBridgeOutput_(obj, requestId) {
  const envelope = {
    source: 'CMWEBS_APPS_SCRIPT',
    requestId: requestId || '',
    payload: obj
  };

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
</head>
<body>
<script>
  window.top.postMessage(${JSON.stringify(envelope).replace(/</g, '\\u003c')}, '*');
</script>
</body>
</html>
`;

  runtimeSnapshotFinish_();

  return HtmlService
    .createHtmlOutput(html)
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function resolveLandlordPrincipal_(request, options) {
  request = request || {};
  options = options || {};

  if (
    request.landlord_session_token
  ) {
    if (
      typeof resolveLandlordEmailSession_ !==
      'function'
    ) {
      return {
        success: false,
        code: 'EMAIL_SESSION_MODULE_REQUIRED',
        message: '找不到 Email session 模組',
        data: null
      };
    }

    const session =
      resolveLandlordEmailSession_(
        request.landlord_session_token || '',
        request.request_id || '',
        options
      );
    if (!session || session.success !== true) {
      return session || {
        success: false,
        code: 'AUTH_REQUIRED',
        message: '請重新登入',
        data: null
      };
    }

    const data =
      session.data || {};
    const user =
      data.user || {};
    const workspace =
      data.workspace || {};
    const membership =
      data.membership || {};

    return {
      success: true,
      code: 'OK',
      message: '',
      data: {
        source: 'email_session',
        user: user,
        workspace: workspace,
        membership: membership,
        user_id:
          data.user_id ||
          user.user_id ||
          '',
        workspace_id:
          data.workspace_id ||
          workspace.workspace_id ||
          '',
        role:
          data.role ||
          membership.role ||
          '',
        line_user_id:
          user.line_user_id ||
          membership.line_user_id ||
          '',
        principal_line_user_id:
          user.line_user_id ||
          membership.line_user_id ||
          ''
      }
    };
  }

  if (
    typeof workspaceLandlordResolveAccess_ !==
    'function'
  ) {
    return {
      success: false,
      code: 'WORKSPACE_MODULE_REQUIRED',
      message: '找不到 Workspace 基礎模組',
      data: null
    };
  }

  const identity = resolveVerifiedLineRequestIdentity_(request);
  if (!identity.success) return identity;

  const access =
    workspaceLandlordResolveAccess_(
      identity.data.sub,
      {
        skip_schema_ensure: false,
        skip_legacy_context_creation: true
      }
    );
  if (!access || access.success !== true) {
    return access || {
      success: false,
      code: 'AUTH_REQUIRED',
      message: '請先登入',
      data: null
    };
  }

  return {
    success: true,
    code: 'OK',
    message: '',
    data: {
      source: 'line',
      user: access.user || {},
      workspace: access.workspace || {},
      membership: access.membership || {},
      user_id:
        access.user && access.user.user_id
          ? access.user.user_id
          : '',
      workspace_id:
        access.workspace &&
        access.workspace.workspace_id
          ? access.workspace.workspace_id
          : '',
      role:
        access.membership &&
        access.membership.role
          ? access.membership.role
          : '',
      line_user_id:
        access.line_user_id || '',
      principal_line_user_id:
        access.principal_line_user_id ||
        access.line_user_id ||
        ''
    }
  };
}

function landlordEmailAuthPostMissingField_(fieldName) {
  return {
    success: false,
    code: 'MISSING_REQUIRED_FIELD',
    message: '缺少必要欄位：' + fieldName,
    data: {
      field: fieldName
    }
  };
}

function landlordEmailAuthPostRequires_(request, fields) {
  for (let index = 0; index < fields.length; index += 1) {
    const field = fields[index];
    if (
      String(
        request[field] === undefined ||
          request[field] === null
          ? ''
          : request[field]
      ).trim() === ''
    ) {
      return landlordEmailAuthPostMissingField_(
        field
      );
    }
  }

  return null;
}


// ==================================================
// Sheet Helpers
// ==================================================

function getSheetObjects_(sheetName) {
  const ss = runtimeSpreadsheet_();
  const sheet = ss.getSheetByName(sheetName);

  if (!sheet) {
    throw new Error('Sheet not found: ' + sheetName);
  }

  const values =
    runtimeSnapshotGetValues_(sheet);

  if (!values || values.length < 2) {
    return [];
  }

  const headers = values[0].map(header => String(header || '').trim());
  const rows = values.slice(1);

  return rows
    .filter(row => row.some(cell => cell !== '' && cell !== null))
    .map(row => {
      const obj = {};

      headers.forEach((header, index) => {
        if (header) {
          obj[header] = row[index];
        }
      });

      return obj;
    });
}


// ==================================================
// Logs
// ==================================================

function logLiffAccess_(params) {
  // The landlord desktop read bridge is intentionally read-only. Do not
  // append a second access-log row for every parallel page read; the write
  // contention can delay the actual response beyond the browser timeout.
  if (
    typeof runtimeSnapshotIsReadEnabled_ === 'function' &&
    runtimeSnapshotIsReadEnabled_()
  ) {
    return;
  }

  try {
    const ss = runtimeSpreadsheet_();
    let sheet = ss.getSheetByName(V2_SHEETS.liffAccessLogs);

    if (!sheet) {
      sheet = ss.insertSheet(V2_SHEETS.liffAccessLogs);
      sheet.appendRow([
        'log_id',
        'created_at',
        'line_user_id',
        'user_id',
        'role',
        'action',
        'target_id',
        'result',
        'error_message',
        'user_agent',
        'ip_hint',
        'notes'
      ]);
    }

    const now = new Date();
    const timestamp = Utilities.formatDate(now, V2_TIMEZONE, 'yyyy-MM-dd HH:mm:ss');
    const logId =
      'LOG-' +
      Utilities.formatDate(now, V2_TIMEZONE, 'yyyyMMddHHmmss') +
      '-' +
      Math.floor(Math.random() * 10000);

    sheet.appendRow([
      logId,
      timestamp,
      params.lineUserId || '',
      params.userId || '',
      params.role || '',
      params.action || '',
      params.targetId || '',
      params.result || '',
      params.errorMessage || '',
      params.userAgent || '',
      params.ipHint || '',
      params.notes || ''
    ]);

  } catch (err) {
    // log 失敗不能影響主流程
  }
}




// ==================================================
// Date Helpers
// ==================================================

function formatDateForLine_(value) {
  if (!value) return '-';

  if (Object.prototype.toString.call(value) === '[object Date]') {
    return Utilities.formatDate(value, V2_TIMEZONE, 'yyyy-MM-dd');
  }

  const text = String(value);

  if (text.indexOf('T') >= 0) {
    const d = new Date(text);

    if (!isNaN(d.getTime())) {
      return Utilities.formatDate(d, V2_TIMEZONE, 'yyyy-MM-dd');
    }
  }

  return text;
}


// ==================================================
// Test Helpers
// ==================================================

function testLineTokenProperty() {
  const token = PropertiesService
    .getScriptProperties()
    .getProperty('LINE_CHANNEL_ACCESS_TOKEN');

  Logger.log(token ? '已讀到 LINE token，長度：' + token.length : '沒有讀到 LINE token');
}

function testUrlFetchPermission() {
  const res = UrlFetchApp.fetch('https://api.line.me', {
    method: 'get',
    muteHttpExceptions: true
  });

  Logger.log('UrlFetchApp permission OK, status=' + res.getResponseCode());
}


// ==================================================
// V1 Paid Status → V2 Bills Sync
// ==================================================

/**
 * 將 V1「3.歷史帳單總表」的已繳狀態同步到 V2_bills
 *
 * 規則：
 * 1. 只把 V1 的「已繳」同步成 V2 paid
 * 2. 不會把 V2 paid 降回 unpaid
 * 3. 依 legacy_ref 比對：
 *    old_bill_YYYY-MM_room_房號
 * 4. 同步時更新 updated_at、notes
 */
function syncV1PaidBillsToV2() {
  const lock = LockService.getScriptLock();

  try {
    lock.waitLock(30000);

    const ss = runtimeSpreadsheet_();

    const legacySheet = ss.getSheetByName(
      V2_SHEETS.legacyBillHistory
    );

    const v2BillSheet = ss.getSheetByName(
      V2_SHEETS.bills
    );

    if (!legacySheet) {
      throw new Error(
        '找不到 V1 工作表：' +
        V2_SHEETS.legacyBillHistory
      );
    }

    if (!v2BillSheet) {
      throw new Error(
        '找不到 V2 工作表：' +
        V2_SHEETS.bills
      );
    }

    if (legacySheet.getLastRow() < 2) {
      return {
        success: true,
        code: 'NO_V1_DATA',
        message: 'V1 沒有可同步資料',
        data: {
          v1_paid_count: 0,
          matched_count: 0,
          updated_count: 0,
          already_paid_count: 0,
          not_found_count: 0,
          not_found: []
        }
      };
    }

    if (v2BillSheet.getLastRow() < 2) {
      return {
        success: false,
        code: 'NO_V2_BILLS',
        message: 'V2_bills 沒有帳單資料'
      };
    }

    const legacyValues =
      legacySheet.getDataRange().getValues();

    const v2Values =
      v2BillSheet.getDataRange().getValues();

    const legacyHeaders = legacyValues[0].map(
      header => String(header || '').trim()
    );

    const v2Headers = v2Values[0].map(
      header => String(header || '').trim()
    );

    const legacyHeaderMap =
      buildHeaderMap_(legacyHeaders);

    const v2HeaderMap =
      buildHeaderMap_(v2Headers);

    validateRequiredHeaders_(
      legacyHeaderMap,
      [
        '結帳年份',
        '結帳月份',
        '房號',
        '繳費狀態'
      ],
      V2_SHEETS.legacyBillHistory
    );

    validateRequiredHeaders_(
      v2HeaderMap,
      [
        'bill_id',
        'bill_month',
        'room_name',
        'payment_status',
        'updated_at',
        'legacy_ref'
      ],
      V2_SHEETS.bills
    );

    /*
     * 建立 V2 legacy_ref 索引
     * key = old_bill_2026-07_room_101
     * value = V2 資料列陣列索引
     */
    const v2IndexByLegacyRef = {};

    for (let i = 1; i < v2Values.length; i++) {
      const row = v2Values[i];

      const legacyRef = normalizeText_(
        row[v2HeaderMap.legacy_ref]
      );

      if (legacyRef) {
        v2IndexByLegacyRef[legacyRef] = i;
      }
    }

    const now = new Date();

    let v1PaidCount = 0;
    let matchedCount = 0;
    let updatedCount = 0;
    let alreadyPaidCount = 0;
    let notFoundCount = 0;

    const notFound = [];
    const updatedBills = [];

    for (let i = 1; i < legacyValues.length; i++) {
      const legacyRow = legacyValues[i];

      const paymentStatus = normalizeText_(
        legacyRow[
          legacyHeaderMap['繳費狀態']
        ]
      );

      if (!isLegacyPaidStatus_(paymentStatus)) {
        continue;
      }

      v1PaidCount++;

      const year = normalizeLegacyYear_(
        legacyRow[
          legacyHeaderMap['結帳年份']
        ]
      );

      const month = normalizeLegacyMonth_(
        legacyRow[
          legacyHeaderMap['結帳月份']
        ]
      );

      const roomName = normalizeRoomName_(
        legacyRow[
          legacyHeaderMap['房號']
        ]
      );

      if (!year || !month || !roomName) {
        notFoundCount++;

        notFound.push({
          sheet_row: i + 1,
          reason: 'V1 年份、月份或房號不完整',
          year: year,
          month: month,
          room_name: roomName
        });

        continue;
      }

      const billMonth =
        year + '-' + month;

      const legacyRef =
        'old_bill_' +
        billMonth +
        '_room_' +
        roomName;

      const v2ArrayIndex =
        v2IndexByLegacyRef[legacyRef];

      if (
        v2ArrayIndex === undefined ||
        v2ArrayIndex === null
      ) {
        notFoundCount++;

        notFound.push({
          sheet_row: i + 1,
          reason: 'V2_bills 找不到相符 legacy_ref',
          legacy_ref: legacyRef,
          bill_month: billMonth,
          room_name: roomName
        });

        continue;
      }

      matchedCount++;

      const v2Row =
        v2Values[v2ArrayIndex];

      const currentV2Status =
        normalizeText_(
          v2Row[
            v2HeaderMap.payment_status
          ]
        ).toLowerCase();

      if (currentV2Status === 'paid') {
        alreadyPaidCount++;
        continue;
      }

      v2Row[
        v2HeaderMap.payment_status
      ] = 'paid';

      v2Row[
        v2HeaderMap.updated_at
      ] = now;

      if (
        v2HeaderMap.notes !== undefined
      ) {
        const oldNote = normalizeText_(
          v2Row[v2HeaderMap.notes]
        );

        const syncNote =
          'V1已繳同步：' +
          Utilities.formatDate(
            now,
            V2_TIMEZONE,
            'yyyy-MM-dd HH:mm:ss'
          );

        v2Row[v2HeaderMap.notes] =
          appendUniqueNote_(
            oldNote,
            syncNote
          );
      }

      updatedCount++;

      updatedBills.push({
        bill_id:
          v2Row[v2HeaderMap.bill_id],

        bill_month:
          v2Row[v2HeaderMap.bill_month],

        room_name:
          v2Row[v2HeaderMap.room_name],

        legacy_ref:
          legacyRef
      });
    }

    /*
     * 批次寫回整個 V2_bills 資料區
     * 避免逐格更新造成效能問題
     */
    if (updatedCount > 0) {
      v2BillSheet
        .getRange(
          2,
          1,
          v2Values.length - 1,
          v2Values[0].length
        )
        .setValues(
          v2Values.slice(1)
        );
    }

    appendV1V2SyncLog_({
      sync_type:
        'v1_paid_to_v2_bills',

      result:
        'success',

      v1_paid_count:
        v1PaidCount,

      matched_count:
        matchedCount,

      updated_count:
        updatedCount,

      already_paid_count:
        alreadyPaidCount,

      not_found_count:
        notFoundCount,

      note:
        notFoundCount > 0
          ? JSON.stringify(
              notFound.slice(0, 20)
            )
          : ''
    });

    return {
      success: true,
      code: 'OK',
      message:
        'V1 已繳狀態同步完成',

      data: {
        v1_paid_count:
          v1PaidCount,

        matched_count:
          matchedCount,

        updated_count:
          updatedCount,

        already_paid_count:
          alreadyPaidCount,

        not_found_count:
          notFoundCount,

        updated_bills:
          updatedBills,

        not_found:
          notFound
      }
    };

  } catch (error) {
    appendV1V2SyncLog_({
      sync_type:
        'v1_paid_to_v2_bills',

      result:
        'failed',

      v1_paid_count: 0,
      matched_count: 0,
      updated_count: 0,
      already_paid_count: 0,
      not_found_count: 0,

      note:
        error.message
    });

    return {
      success: false,
      code: 'SYNC_ERROR',
      message:
        '同步失敗：' +
        error.message
    };

  } finally {
    try {
      lock.releaseLock();
    } catch (error) {
      // 忽略釋放鎖定失敗
    }
  }
}


/**
 * 建立欄位名稱索引
 */
function buildHeaderMap_(headers) {
  const map = {};

  headers.forEach(
    (header, index) => {
      const key =
        String(header || '').trim();

      if (key) {
        map[key] = index;
      }
    }
  );

  return map;
}


/**
 * 驗證必要欄位
 */
function validateRequiredHeaders_(
  headerMap,
  requiredHeaders,
  sheetName
) {
  const missing =
    requiredHeaders.filter(
      header =>
        headerMap[header] === undefined
    );

  if (missing.length > 0) {
    throw new Error(
      sheetName +
      ' 缺少欄位：' +
      missing.join(', ')
    );
  }
}


/**
 * V1 繳費狀態是否代表已繳
 */
function isLegacyPaidStatus_(value) {
  const text =
    normalizeText_(value)
      .replace(/\s+/g, '')
      .toLowerCase();

  return [
    '已繳',
    '已繳款',
    '已付款',
    'paid',
    'completed'
  ].indexOf(text) !== -1;
}


/**
 * V1 年份格式轉換
 */
function normalizeLegacyYear_(value) {
  if (
    value === null ||
    value === undefined ||
    value === ''
  ) {
    return '';
  }

  if (
    Object.prototype.toString.call(value) ===
    '[object Date]'
  ) {
    return Utilities.formatDate(
      value,
      V2_TIMEZONE,
      'yyyy'
    );
  }

  const match =
    String(value).match(/\d{4}/);

  return match
    ? match[0]
    : '';
}


/**
 * V1 月份格式轉換
 * 7月 → 07
 * 07 → 07
 */
function normalizeLegacyMonth_(value) {
  if (
    value === null ||
    value === undefined ||
    value === ''
  ) {
    return '';
  }

  if (
    Object.prototype.toString.call(value) ===
    '[object Date]'
  ) {
    return Utilities.formatDate(
      value,
      V2_TIMEZONE,
      'MM'
    );
  }

  const match =
    String(value).match(/\d{1,2}/);

  if (!match) {
    return '';
  }

  const month =
    Number(match[0]);

  if (
    month < 1 ||
    month > 12
  ) {
    return '';
  }

  return String(month).padStart(
    2,
    '0'
  );
}


/**
 * 標準化房號
 */
function normalizeRoomName_(value) {
  if (
    value === null ||
    value === undefined
  ) {
    return '';
  }

  let text =
    String(value).trim();

  if (!text) {
    return '';
  }

  /*
   * Google Sheet 可能把 101 讀成數字，
   * String 後仍會是 101。
   */
  text = text.replace(
    /\.0+$/,
    ''
  );

  return text;
}


/**
 * 標準化文字
 */
function normalizeText_(value) {
  if (
    value === null ||
    value === undefined
  ) {
    return '';
  }

  return String(value).trim();
}


/**
 * 附加備註，避免完全相同內容重複寫入
 */
function appendUniqueNote_(
  originalNote,
  newNote
) {
  originalNote =
    normalizeText_(originalNote);

  newNote =
    normalizeText_(newNote);

  if (!newNote) {
    return originalNote;
  }

  if (
    originalNote.indexOf(newNote) !== -1
  ) {
    return originalNote;
  }

  return originalNote
    ? originalNote + '｜' + newNote
    : newNote;
}


/**
 * 寫入同步紀錄
 */
function appendV1V2SyncLog_(data) {
  try {
    const ss =
      runtimeSpreadsheet_();

    const sheetName =
      'V2_sync_logs';

    let sheet =
      ss.getSheetByName(
        sheetName
      );

    const headers = [
      'created_at',
      'sync_type',
      'result',
      'v1_paid_count',
      'matched_count',
      'updated_count',
      'already_paid_count',
      'not_found_count',
      'note'
    ];

    if (!sheet) {
      sheet =
        ss.insertSheet(
          sheetName
        );

      sheet.appendRow(
        headers
      );
    }

    sheet.appendRow([
      new Date(),
      data.sync_type || '',
      data.result || '',
      Number(
        data.v1_paid_count || 0
      ),
      Number(
        data.matched_count || 0
      ),
      Number(
        data.updated_count || 0
      ),
      Number(
        data.already_paid_count || 0
      ),
      Number(
        data.not_found_count || 0
      ),
      data.note || ''
    ]);

  } catch (error) {
    // 同步紀錄失敗不能影響主流程
  }
}


/**
 * 測試同步並查看執行結果
 */
function testSyncV1PaidBillsToV2() {
  const result =
    syncV1PaidBillsToV2();

  Logger.log(
    JSON.stringify(
      result,
      null,
      2
    )
  );
}

// ==================================================
// V1 → V2 已繳狀態自動同步觸發器
// ==================================================

/**
 * 安裝 V1 已繳狀態自動同步觸發器
 *
 * 執行一次即可。
 * 系統會先刪除既有同名觸發器，避免重複建立。
 */
function installV1PaidSyncTrigger() {
  const handlerName =
    'syncV1PaidBillsToV2';

  const triggers =
    ScriptApp.getProjectTriggers();

  triggers.forEach(function (trigger) {
    if (
      trigger.getHandlerFunction() ===
      handlerName
    ) {
      ScriptApp.deleteTrigger(trigger);
    }
  });

  ScriptApp
    .newTrigger(handlerName)
    .timeBased()
    .everyMinutes(5)
    .create();

  Logger.log(
    JSON.stringify({
      success: true,
      message:
        '已建立 V1 → V2 已繳狀態同步觸發器',
      interval_minutes: 5,
      handler:
        handlerName
    })
  );
}


/**
 * 移除 V1 → V2 同步觸發器
 */
function removeV1PaidSyncTrigger() {
  const handlerName =
    'syncV1PaidBillsToV2';

  let removedCount = 0;

  ScriptApp
    .getProjectTriggers()
    .forEach(function (trigger) {
      if (
        trigger.getHandlerFunction() ===
        handlerName
      ) {
        ScriptApp.deleteTrigger(trigger);
        removedCount++;
      }
    });

  Logger.log(
    JSON.stringify({
      success: true,
      removed_count:
        removedCount
    })
  );
}


/**
 * 查看同步觸發器是否已建立
 */
function checkV1PaidSyncTrigger() {
  const handlerName =
    'syncV1PaidBillsToV2';

  const matchedTriggers =
    ScriptApp
      .getProjectTriggers()
      .filter(function (trigger) {
        return (
          trigger.getHandlerFunction() ===
          handlerName
        );
      });

  Logger.log(
    JSON.stringify({
      success: true,
      installed:
        matchedTriggers.length > 0,
      trigger_count:
        matchedTriggers.length,
      handler:
        handlerName
    })
  );
}
