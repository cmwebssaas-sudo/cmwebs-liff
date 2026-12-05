/**
 * CMWebs V2 Workspace Operational Access Layer
 *
 * 目的：
 * - 將現有以 landlord_line_user_id / landlord_id 為核心的房東 API，
 *   接到 V2_users → V2_workspace_members → V2_workspaces 權限模型。
 * - 受邀加入同一 Workspace 的團隊成員，可以依角色權限共用原房東資料。
 * - 保留原有 Legacy API 與資料表，採代理方式逐步遷移。
 *
 * 本檔新增的路由代理函式：
 * - getWorkspaceLandlordHomeByLineUid_
 * - getWorkspaceLandlordArrearsByLineUid_
 * - getWorkspaceLandlordTenantsByLineUid_
 * - getWorkspaceLandlordLineLogsByLineUid_
 * - workspaceLandlordSendTenantMessageByLineUid_
 * - getWorkspaceLandlordMessagesInitByLineUid_
 * - updateWorkspaceLandlordTenantMessageByLineUid_
 * - getWorkspaceLandlordPaymentReportsInitByLineUid_
 * - updateWorkspaceLandlordPaymentReportByLineUid_
 * - settleWorkspaceLandlordPaymentReportByLineUid_
 * - manualSettleWorkspaceLandlordBillByLineUid_
 * - reopenWorkspaceLandlordBillByLineUid_
 * - getWorkspaceLandlordTestBillArchiveCandidatesByLineUid_
 * - archiveTestWorkspaceLandlordBillByLineUid_
 * - getWorkspaceLandlordPaidBillsInitByLineUid_
 * - getWorkspaceLandlordContractRequestsInitByLineUid_
 * - updateWorkspaceLandlordContractRequestByLineUid_
 *
 * 依賴：
 * - V2_WORKSPACES.gs
 * - V2_API.gs
 * - V2_LANDLORD_MANAGEMENT.gs
 * - V2_CONTRACT_REQUESTS_TERMS_PENALTY.gs
 * - 既有付款銷帳相關 Apps Script 檔案
 */

const V2_WORKSPACE_OPERATIONAL_SHEETS_ = [
  {
    sheet_name:
      'V2_bills',
    landlord_id_headers: [
      'landlord_id'
    ],
    landlord_line_headers: [
      'landlord_line_user_id',
      'line_user_id'
    ]
  },
  {
    sheet_name:
      'V2_payments',
    landlord_id_headers: [
      'landlord_id'
    ],
    landlord_line_headers: [
      'landlord_line_user_id'
    ]
  },
  {
    sheet_name:
      'V2_payment_reports',
    landlord_id_headers: [
      'landlord_id'
    ],
    landlord_line_headers: [
      'landlord_line_user_id'
    ]
  },
  {
    sheet_name:
      'V2_tenant_messages',
    landlord_id_headers: [
      'landlord_id'
    ],
    landlord_line_headers: [
      'landlord_line_user_id'
    ]
  },
  {
    sheet_name:
      'V2_contract_requests',
    landlord_id_headers: [
      'landlord_id'
    ],
    landlord_line_headers: [
      'landlord_line_user_id'
    ]
  },
  {
    sheet_name:
      'V2_contracts',
    landlord_id_headers: [
      'landlord_id'
    ],
    landlord_line_headers: [
      'landlord_line_user_id'
    ]
  },
  {
    sheet_name:
      'V2_line_message_logs',
    landlord_id_headers: [
      'landlord_id'
    ],
    landlord_line_headers: [
      'landlord_line_user_id',
      'sender_line_user_id'
    ]
  },
  {
    sheet_name:
      'V2_properties',
    landlord_id_headers: [
      'landlord_id'
    ],
    landlord_line_headers: []
  },
  {
    sheet_name:
      'V2_rooms',
    landlord_id_headers: [
      'landlord_id'
    ],
    landlord_line_headers: []
  }
];


// ==================================================
// Read proxies
// ==================================================

function getWorkspaceLandlordHomeByLineUid_(
  lineUserId
) {
  /*
   * Workspace 原生首頁優先。
   * 即使 Code.gs 仍呼叫舊 wrapper，也不再落回
   * V2_landlord_home_view.line_user_id 的 Legacy 查詢。
   */
  if (
    typeof getWorkspaceLandlordHomeNativeByLineUid_ ===
    'function'
  ) {
    return getWorkspaceLandlordHomeNativeByLineUid_(
      lineUserId
    );
  }

  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_home',
    'read',
    function (principalLineUserId) {
      if (
        typeof getLandlordHomeByLineUid !==
        'function'
      ) {
        return workspaceResult_(
          false,
          'WORKSPACE_NATIVE_FUNCTION_NOT_FOUND',
          '找不到 Workspace 原生首頁函式，請確認 V2_WORKSPACE_DASHBOARD_NATIVE.gs 已加入專案'
        );
      }

      return getLandlordHomeByLineUid(
        principalLineUserId
      );
    }
  );
}


function getWorkspaceLandlordArrearsByLineUid_(
  lineUserId
) {
  /*
   * 舊 Code.gs 的 landlord_arrears 路由仍會呼叫此 wrapper。
   * 這裡直接轉到 Workspace 原生欠款查詢，阻止 LANDLORD_NOT_FOUND。
   */
  if (
    typeof getWorkspaceLandlordArrearsNativeByLineUid_ ===
    'function'
  ) {
    return getWorkspaceLandlordArrearsNativeByLineUid_(
      lineUserId
    );
  }

  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_arrears',
    'read',
    function (principalLineUserId) {
      if (
        typeof getLandlordArrearsByLineUid !==
        'function'
      ) {
        return workspaceResult_(
          false,
          'WORKSPACE_NATIVE_FUNCTION_NOT_FOUND',
          '找不到 Workspace 原生欠款函式，請確認 V2_WORKSPACE_DASHBOARD_NATIVE.gs 已加入專案'
        );
      }

      return getLandlordArrearsByLineUid(
        principalLineUserId
      );
    }
  );
}


function getWorkspaceLandlordTestBillArchiveCandidatesByLineUid_(
  lineUserId
) {
  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_bill_test_archive_candidates',
    'read',
    function (principalLineUserId, access) {
      const ss = runtimeSpreadsheet_();
      const billSheet = ss.getSheetByName(
        V2_BILLING_SHEETS_.bills
      );
      const roomSheet = ss.getSheetByName(
        V2_BILLING_SHEETS_.rooms
      );

      const bills =
        typeof billingGetWorkspaceRows_ === 'function'
          ? billingGetWorkspaceRows_(billSheet, access)
          : [];
      const rooms =
        typeof billingGetWorkspaceRows_ === 'function'
          ? billingGetWorkspaceRows_(roomSheet, access)
          : [];
      const roomsById = {};

      rooms.forEach(function (room) {
        const roomId = String(
          room && room.room_id || ''
        ).trim();

        if (roomId) {
          roomsById[roomId] = room;
        }
      });

      const candidates = bills
        .filter(function (bill) {
          const room = roomsById[
            String(bill && bill.room_id || '').trim()
          ];

          return (
            room &&
            typeof landlordTestBillArchiveIsClosedRoom_ === 'function' &&
            landlordTestBillArchiveIsClosedRoom_(room) &&
            typeof landlordTestBillArchiveIsUnpaid_ === 'function' &&
            landlordTestBillArchiveIsUnpaid_(bill)
          );
        })
        .map(function (bill) {
          const room = roomsById[
            String(bill && bill.room_id || '').trim()
          ];

          return {
            bill_id: String(bill.bill_id || '').trim(),
            room_id: String(bill.room_id || '').trim(),
            room_name: String(
              bill.room_name || room.room_name || ''
            ).trim(),
            room_account_status: String(
              room.account_status || ''
            ).trim().toLowerCase()
          };
        })
        .filter(function (candidate) {
          return Boolean(candidate.bill_id);
        });

      return workspaceResult_(
        true,
        'OK',
        '查詢成功',
        { candidates: candidates }
      );
    }
  );
}


function getWorkspaceLandlordTenantsByLineUid_(
  lineUserId
) {
  /*
   * 舊 Code.gs 的 landlord_tenants 路由仍會呼叫此 wrapper。
   * 這裡直接轉到 Workspace 原生房客清單。
   */
  if (
    typeof getWorkspaceLandlordTenantsNativeByLineUid_ ===
    'function'
  ) {
    return getWorkspaceLandlordTenantsNativeByLineUid_(
      lineUserId
    );
  }

  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_tenants',
    'read',
    function (principalLineUserId) {
      if (
        typeof getLandlordTenantsByLineUid !==
        'function'
      ) {
        return workspaceResult_(
          false,
          'WORKSPACE_NATIVE_FUNCTION_NOT_FOUND',
          '找不到 Workspace 原生房客函式，請確認 V2_WORKSPACE_DASHBOARD_NATIVE.gs 已加入專案'
        );
      }

      return getLandlordTenantsByLineUid(
        principalLineUserId
      );
    }
  );
}


function getWorkspaceLandlordLineLogsByLineUid_(
  lineUserId,
  tenantId,
  tenantUserId
) {
  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_line_logs',
    'read',
    function (principalLineUserId) {
      if (
        typeof getLandlordLineLogsByLineUid !==
        'function'
      ) {
        return workspaceResult_(
          false,
          'LEGACY_FUNCTION_NOT_FOUND',
          '找不到 LINE 紀錄查詢函式'
        );
      }

      return getLandlordLineLogsByLineUid(
        principalLineUserId,
        tenantId,
        tenantUserId
      );
    }
  );
}


function getWorkspaceLandlordMessagesInitByLineUid_(
  lineUserId
) {
  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_messages_init',
    'read',
    function (principalLineUserId) {
      if (
        typeof getLandlordMessagesInitByLineUid !==
        'function'
      ) {
        return workspaceResult_(
          false,
          'LEGACY_FUNCTION_NOT_FOUND',
          '找不到房客訊息管理函式'
        );
      }

      return getLandlordMessagesInitByLineUid(
        principalLineUserId
      );
    }
  );
}


function getWorkspaceLandlordRepairTicketsInitByLineUid_(
  lineUserId,
  filters
) {
  const sourceFilters = filters || {};
  const safeFilters = {};
  if (sourceFilters.room_id) safeFilters.room_id = sourceFilters.room_id;
  if (sourceFilters.status) safeFilters.status = sourceFilters.status;

  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_repair_tickets_init',
    'read',
    function(principalLineUserId, access) {
      if (typeof getLandlordRepairTicketsInitByLineUid_ !== 'function') {
        return workspaceResult_(
          false,
          'REPAIR_TICKET_MODULE_REQUIRED',
          '找不到報修工單查詢函式'
        );
      }
      return getLandlordRepairTicketsInitByLineUid_(
        principalLineUserId,
        access,
        safeFilters
      );
    }
  );
}


function getWorkspaceLandlordPaymentReportsInitByLineUid_(
  lineUserId
) {
  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_payment_reports_init',
    'read',
    function (principalLineUserId) {
      if (
        typeof getLandlordPaymentReportsInitByLineUid !==
        'function'
      ) {
        return workspaceResult_(
          false,
          'LEGACY_FUNCTION_NOT_FOUND',
          '找不到付款回報管理函式'
        );
      }

      return getLandlordPaymentReportsInitByLineUid(
        principalLineUserId
      );
    }
  );
}


function getWorkspaceLandlordPaidBillsInitByLineUid_(
  lineUserId
) {
  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_paid_bills_init',
    'read',
    function (principalLineUserId) {
      if (
        typeof getLandlordPaidBillsInitByLineUid_ !==
        'function'
      ) {
        return workspaceResult_(
          false,
          'LEGACY_FUNCTION_NOT_FOUND',
          '找不到已繳帳單查詢函式'
        );
      }

      return getLandlordPaidBillsInitByLineUid_(
        principalLineUserId
      );
    }
  );
}


function getWorkspaceLandlordContractRequestsInitByLineUid_(
  lineUserId
) {
  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_contract_requests_init',
    'read',
    function (principalLineUserId) {
      if (
        typeof getLandlordContractRequestsInitByLineUid_ !==
        'function'
      ) {
        return workspaceResult_(
          false,
          'LEGACY_FUNCTION_NOT_FOUND',
          '找不到合約申請管理函式'
        );
      }

      return getLandlordContractRequestsInitByLineUid_(
        principalLineUserId
      );
    }
  );
}


/**
 * 房東首頁單次載入。
 *
 * 首頁原本平行請求 landlord_home、合約申請、付款回報與房客訊息四條
 * read route；每條都會重跑 Workspace/RBAC 與 legacy landlord identity
 * 解析。這裡只在入口解析一次 access，再把同一個受驗證 principal 傳給
 * 既有資料建立函式。舊 route 保持不變，供各自頁面與相容性使用。
 */
function getWorkspaceLandlordHomeBootstrapByLineUid_(
  lineUserId,
  section,
  readView
) {
  const result = workspaceLandlordProxy_(
    lineUserId,
    'landlord_home_bootstrap',
    'read',
    function (principalLineUserId, access) {
      const ss =
        typeof runtimeSpreadsheet_ === 'function'
          ? runtimeSpreadsheet_()
          : SpreadsheetApp.getActiveSpreadsheet();

      const data = section === 'actions' ? null :
        workspaceDashboardLoadData_(
          ss,
          access,
          {
            mode: section === 'home' ? 'home' : 'full'
          }
        );

      const homeResult = section === 'actions' ? { success: true, data: {} } :
        workspaceDashboardBuildHomeResult_(
          access,
          data
        );

      if (
        !homeResult ||
        homeResult.success !== true
      ) {
        return homeResult ||
          workspaceResult_(
            false,
            'LANDLORD_HOME_BOOTSTRAP_ERROR',
            '首頁資料讀取失敗'
          );
      }

      if (section === 'home') {
        return { success: true, code: 'OK', message: '查詢成功', data: { home: homeResult.data || {} } };
      }

      const landlord =
        workspaceLandlordBootstrapLegacyIdentity_(
          access
        );

      const contractResult =
        getLandlordContractRequestsInitByLineUid_(
          principalLineUserId,
          landlord,
          ss
        );

      const paymentResult =
        getLandlordPaymentReportsInitByLineUid(
          principalLineUserId,
          landlord
        );

      const messageResult =
        getLandlordMessagesInitByLineUid(
          principalLineUserId,
          landlord
        );

      const initiatedContractResult =
        typeof landlordInitiatedContractListByAccess_ ===
          'function'
          ? landlordInitiatedContractListByAccess_(
              access
            )
          : workspaceResult_(
              false,
              'LANDLORD_INITIATED_CONTRACT_MODULE_REQUIRED',
              '找不到房東發起合約模組'
            );

      if (section === 'actions') {
        const failed = [contractResult, paymentResult, messageResult, initiatedContractResult]
          .filter(function (result) { return !result || result.success !== true; });
        if (failed.length) {
          return failed[0] || workspaceResult_(false, 'HOME_ACTIONS_ERROR', '待辦資料讀取失敗');
        }
      }

      return {
        success: true,
        code: 'OK',
        message: '查詢成功',
        data: {
          home: homeResult.data || {},
          contract_requests:
            workspaceLandlordBootstrapResultData_(
              contractResult
            ),
          payment_reports:
            workspaceLandlordBootstrapResultData_(
              paymentResult
            ),
          messages:
            workspaceLandlordBootstrapResultData_(
              messageResult
            ),
          landlord_initiated_contracts:
            workspaceLandlordBootstrapResultData_(
              initiatedContractResult
            ),
          landlord_initiated_contracts_error:
            initiatedContractResult &&
            initiatedContractResult.success !== true
              ? {
                  code:
                    initiatedContractResult.code ||
                    'LANDLORD_INITIATED_CONTRACT_ERROR',
                  message:
                    initiatedContractResult.message ||
                    '房東發起合約資料讀取失敗'
                }
              : null
        }
      };
    }
  );
  return readView === 'summary' && section !== 'home'
    ? workspaceLandlordReadSummary_(result, 'home') : result;
}

// Explicit summary reads retain display counters and statuses. Detail/default
// reads continue to return their original GAS-only contract information.
function workspaceLandlordReadSummary_(result, kind) {
  if (!result || result.success !== true || !result.data) return result;
  const data = Object.assign({}, result.data);
  function compact(block, arrayKey, fields) {
    const value = Object.assign({}, block || {});
    if (Array.isArray(value[arrayKey])) value[arrayKey] = value[arrayKey].map(function (row) {
      const summary = {};
      fields.forEach(function (key) { if (Object.prototype.hasOwnProperty.call(row,key)) summary[key]=row[key]; });
      return summary;
    });
    return value;
  }
  if (kind === 'home') {
    data.contract_requests = compact(data.contract_requests,'requests',['request_id','status']);
    data.payment_reports = compact(data.payment_reports,'reports',['report_id','status']);
    data.messages = compact(data.messages,'messages',['message_id','status']);
    data.landlord_initiated_contracts = compact(data.landlord_initiated_contracts,'items',['contract_id','contract_status','status']);
  }
  if (kind === 'tenants' && Array.isArray(data.tenants)) {
    data.tenants = data.tenants.map(function (tenant) {
      const summary = Object.assign({}, tenant);
      delete summary.contract_history;
      return summary;
    });
  }
  return Object.assign({}, result, {data:data});
}

function testV2ReadSummaryProjection() {
  const original={success:true,data:{contract_requests:{summary:{pending:1},requests:[{request_id:'SYNTHETIC_REQUEST',status:'pending',requested_terms_snapshot_json:'SYNTHETIC_PRIVATE'}]},
    landlord_initiated_contracts:{items:[{contract_id:'SYNTHETIC_CONTRACT',contract_status:'pending_tenant_signature',identity_document_url:'SYNTHETIC_PRIVATE'}]}}};
  const before=JSON.stringify(original),summary=workspaceLandlordReadSummary_(original,'home');
  if(JSON.stringify(summary).indexOf('SYNTHETIC_PRIVATE')!==-1||JSON.stringify(original)!==before||summary.data.contract_requests.summary.pending!==1) throw new Error('Summary projection failed');
  const tenants={success:true,data:{tenants:[{tenant_id:'SYNTHETIC_TENANT',unpaid_total_amount:1250,contract_history:[{contract_file_url:'SYNTHETIC_PRIVATE'}]}]}};
  const list=workspaceLandlordReadSummary_(tenants,'tenants');
  if(list.data.tenants[0].unpaid_total_amount!==1250||Object.prototype.hasOwnProperty.call(list.data.tenants[0],'contract_history')||!tenants.data.tenants[0].contract_history) throw new Error('Tenant summary projection failed');
  return {success:true,code:'READ_SUMMARY_TEST_PASSED'};
}


function workspaceLandlordBootstrapLegacyIdentity_(
  access
) {
  const principal =
    access && access.principal
      ? access.principal
      : {};

  const lineUserId =
    workspaceText_(
      principal.line_user_id ||
      (
        access &&
        access.principal_line_user_id
      )
    );

  return {
    landlord_id:
      workspaceText_(
        principal.landlord_id ||
        (
          access &&
          access.principal_landlord_id
        )
      ),
    landlord_user_id:
      workspaceText_(
        principal.landlord_user_id
      ),
    landlord_line_user_id:
      lineUserId,
    line_user_id:
      lineUserId,
    user_id:
      workspaceText_(
        principal.landlord_user_id
      ),
    landlord_name:
      workspaceText_(
        principal.landlord_name
      )
  };
}


function workspaceLandlordBootstrapResultData_(
  result
) {
  return result && result.success === true
    ? (result.data || {})
    : {};
}


// ==================================================
// Write proxies
// ==================================================

function workspaceLandlordSendTenantMessageByLineUid_(
  lineUserId,
  tenantId,
  tenantUserId,
  messageType,
  messageText
) {
  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_send_tenant_message',
    'message_write',
    function (principalLineUserId) {
      if (
        typeof landlordSendTenantMessageByLineUid_ !==
        'function'
      ) {
        return workspaceResult_(
          false,
          'LEGACY_FUNCTION_NOT_FOUND',
          '找不到房客訊息發送函式'
        );
      }

      return landlordSendTenantMessageByLineUid_(
        principalLineUserId,
        tenantId,
        tenantUserId,
        messageType,
        messageText
      );
    }
  );
}


function updateWorkspaceLandlordTenantMessageByLineUid_(
  lineUserId,
  messageId,
  status,
  landlordReply
) {
  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_message_update',
    'message_write',
    function (principalLineUserId) {
      if (
        typeof updateLandlordTenantMessageByLineUid_ !==
        'function'
      ) {
        return workspaceResult_(
          false,
          'LEGACY_FUNCTION_NOT_FOUND',
          '找不到房客訊息更新函式'
        );
      }

      return updateLandlordTenantMessageByLineUid_(
        principalLineUserId,
        messageId,
        status,
        landlordReply
      );
    }
  );
}


function updateWorkspaceLandlordRepairTicketByLineUid_(
  lineUserId,
  ticketId,
  input
) {
  const sourceInput = input || {};
  const safeInput = {
    status: sourceInput.status || '',
    public_reply: sourceInput.public_reply || '',
    responsibility_party: sourceInput.responsibility_party || '',
    estimated_cost: sourceInput.estimated_cost || '',
    actual_cost: sourceInput.actual_cost || ''
  };

  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_repair_ticket_update',
    'message_write',
    function(principalLineUserId, access) {
      if (typeof updateLandlordRepairTicketByLineUid_ !== 'function') {
        return workspaceResult_(
          false,
          'REPAIR_TICKET_MODULE_REQUIRED',
          '找不到報修工單更新函式'
        );
      }
      return updateLandlordRepairTicketByLineUid_(
        principalLineUserId,
        ticketId,
        safeInput,
        access
      );
    }
  );
}


function updateWorkspaceLandlordPaymentReportByLineUid_(
  lineUserId,
  reportId,
  decision,
  rejectReason,
  landlordNote
) {
  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_payment_report_update',
    'payment_write',
    function (principalLineUserId) {
      if (
        typeof updateLandlordPaymentReportByLineUid_ !==
        'function'
      ) {
        return workspaceResult_(
          false,
          'LEGACY_FUNCTION_NOT_FOUND',
          '找不到付款回報處理函式'
        );
      }

      return updateLandlordPaymentReportByLineUid_(
        principalLineUserId,
        reportId,
        decision,
        rejectReason,
        landlordNote
      );
    }
  );
}


function settleWorkspaceLandlordPaymentReportByLineUid_(
  lineUserId,
  reportId,
  landlordNote
) {
  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_payment_report_settle',
    'payment_write',
    function (principalLineUserId) {
      if (
        typeof settleLandlordPaymentReportByLineUid_ !==
        'function'
      ) {
        return workspaceResult_(
          false,
          'SETTLEMENT_FUNCTION_NOT_FOUND',
          '找不到付款回報正式銷帳函式'
        );
      }

      return settleLandlordPaymentReportByLineUid_(
        principalLineUserId,
        reportId,
        landlordNote
      );
    }
  );
}


function manualSettleWorkspaceLandlordBillByLineUid_(
  lineUserId,
  billId,
  paymentDate,
  paymentMethod,
  paymentAmount,
  bankLast5,
  confirmationSource,
  landlordNote,
  notifyTenant
) {
  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_bill_manual_settle',
    'payment_write',
    function (principalLineUserId) {
      if (
        typeof manualSettleLandlordBillByLineUid_ !==
        'function'
      ) {
        return workspaceResult_(
          false,
          'SETTLEMENT_FUNCTION_NOT_FOUND',
          '找不到手動銷帳函式'
        );
      }

      return manualSettleLandlordBillByLineUid_(
        principalLineUserId,
        billId,
        paymentDate,
        paymentMethod,
        paymentAmount,
        bankLast5,
        confirmationSource,
        landlordNote,
        notifyTenant
      );
    }
  );
}


function reopenWorkspaceLandlordBillByLineUid_(
  lineUserId,
  billId,
  reversalReason,
  notifyTenant
) {
  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_bill_reopen',
    'payment_write',
    function (principalLineUserId) {
      if (
        typeof reopenLandlordBillByLineUid_ !==
        'function'
      ) {
        return workspaceResult_(
          false,
          'SETTLEMENT_FUNCTION_NOT_FOUND',
          '找不到撤銷銷帳函式'
        );
      }

      return reopenLandlordBillByLineUid_(
        principalLineUserId,
        billId,
        reversalReason,
        notifyTenant
      );
    }
  );
}


function archiveTestWorkspaceLandlordBillByLineUid_(
  lineUserId,
  billId,
  archiveReason
) {
  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_bill_test_archive',
    'payment_write',
    function (principalLineUserId) {
      if (
        typeof archiveTestLandlordBillByLineUid_ !==
        'function'
      ) {
        return workspaceResult_(
          false,
          'TEST_BILL_ARCHIVE_FUNCTION_NOT_FOUND',
          '找不到測試帳單封存函式'
        );
      }

      return archiveTestLandlordBillByLineUid_(
        principalLineUserId,
        billId,
        archiveReason
      );
    }
  );
}


function voidWorkspaceLandlordBillByLineUid_(
  lineUserId,
  billId,
  voidReason
) {
  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_bill_void',
    'payment_write',
    function (principalLineUserId) {
      if (
        typeof voidLandlordBillByLineUid_ !==
        'function'
      ) {
        return workspaceResult_(
          false,
          'BILL_VOID_FUNCTION_NOT_FOUND',
          '找不到帳單作廢函式'
        );
      }

      return voidLandlordBillByLineUid_(
        principalLineUserId,
        billId,
        voidReason
      );
    }
  );
}


function updateWorkspaceLandlordContractRequestByLineUid_(
  lineUserId,
  requestId,
  newStatus,
  landlordNote,
  decisionData
) {
  return workspaceLandlordProxy_(
    lineUserId,
    'landlord_contract_request_update',
    'contract_write',
    function (principalLineUserId) {
      if (
        typeof updateLandlordContractRequestByLineUid_ !==
        'function'
      ) {
        return workspaceResult_(
          false,
          'LEGACY_FUNCTION_NOT_FOUND',
          '找不到合約申請處理函式'
        );
      }

      return updateLandlordContractRequestByLineUid_(
        principalLineUserId,
        requestId,
        newStatus,
        landlordNote,
        decisionData
      );
    }
  );
}


function getWorkspaceLandlordInitiatedContractsInitBySession_(
  sessionToken
) {
  if (
    typeof landlordInitiatedContractListBySession_ !==
    'function'
  ) {
    return workspaceResult_(
      false,
      'LANDLORD_INITIATED_CONTRACT_MODULE_REQUIRED',
      '找不到房東發起合約模組'
    );
  }

  return landlordInitiatedContractListBySession_(
    sessionToken
  );
}


function createWorkspaceLandlordInitiatedContractBySession_(
  sessionToken,
  mode,
  input
) {
  if (
    typeof landlordInitiatedContractHandlePost_ !==
    'function'
  ) {
    return workspaceResult_(
      false,
      'LANDLORD_INITIATED_CONTRACT_MODULE_REQUIRED',
      '找不到房東發起合約模組'
    );
  }

  const action =
    String(mode || '').toLowerCase() ===
    'renewal'
      ? 'landlord_contract_initiate_renewal'
      : 'landlord_contract_initiate_new';

  return landlordInitiatedContractHandlePost_(
    JSON.stringify({
      action: action,
      session_token: sessionToken,
      input: input || {}
    })
  );
}


function cancelWorkspaceLandlordInitiatedContractBySession_(
  sessionToken,
  inviteId
) {
  if (
    typeof landlordInitiatedContractHandlePost_ !==
    'function'
  ) {
    return workspaceResult_(
      false,
      'LANDLORD_INITIATED_CONTRACT_MODULE_REQUIRED',
      '找不到房東發起合約模組'
    );
  }

  return landlordInitiatedContractHandlePost_(
    JSON.stringify({
      action: 'landlord_contract_invite_cancel',
      session_token: sessionToken,
      invite_id: inviteId
    })
  );
}


// ==================================================
// Proxy core
// ==================================================

function workspaceLandlordProxy_(
  lineUserId,
  action,
  policy,
  executor
) {
  try {
    const access =
      workspaceLandlordResolveAccess_(
        lineUserId,
        {
          require_onboarding:
            true,
          skip_schema_ensure:
            policy === 'read'
        }
      );

    if (!access.success) {
      return access;
    }

    const permission =
      workspaceLandlordCheckPolicy_(
        access,
        policy
      );

    if (!permission.success) {
      workspaceLandlordLog_(
        access,
        action,
        false,
        permission.message
      );

      return permission;
    }

    const result =
      executor(
        access.principal_line_user_id,
        access
      );

    const attached =
      workspaceLandlordAttachContext_(
        result,
        access
      );

    workspaceLandlordLog_(
      access,
      action,
      Boolean(
        attached &&
        attached.success === true
      ),
      attached &&
      attached.message
        ? attached.message
        : ''
    );

    return attached;

  } catch (error) {
    return workspaceResult_(
      false,
      'WORKSPACE_ACCESS_ERROR',
      'Workspace 存取錯誤：' +
        error.message
    );
  }
}


function workspaceLandlordResolveAccess_(
  lineUserId,
  options
) {
  lineUserId =
    workspaceText_(
      lineUserId
    );

  options =
    options || {};

  if (!lineUserId) {
    return workspaceResult_(
      false,
      'MISSING_LINE_UID',
      '缺少 LINE User ID'
    );
  }

  // A token from a landlord's own LINE channel opens only that Workspace.
  const channelScope =
    typeof lineRequestChannelScope_ === 'function'
      ? lineRequestChannelScope_()
      : null;

  if (channelScope && channelScope.workspace_id) {
    if (
      workspaceText_(options.workspace_id) &&
      workspaceText_(options.workspace_id).toUpperCase() !==
        channelScope.workspace_id
    ) {
      return lineRequestChannelDenied_(options.workspace_id);
    }
    options = Object.assign({}, options, {
      workspace_id: channelScope.workspace_id
    });
  }

  const accessCacheKey =
    lineUserId + '|' +
    workspaceText_(options.workspace_id) + '|' +
    (options.require_onboarding === true ? 'onboarding' : 'any');
  const cachedAccess =
    typeof runtimeSnapshotGetContext_ === 'function'
      ? runtimeSnapshotGetContext_('workspace_access', accessCacheKey)
      : null;

  if (cachedAccess) {
    return (
      channelScope &&
      cachedAccess.workspace &&
      lineRequestChannelDenied_(cachedAccess.workspace.workspace_id)
    ) || cachedAccess;
  }

  if (
    typeof workspaceEnsureSchema_ !==
    'function'
  ) {
    return workspaceResult_(
      false,
      'WORKSPACE_MODULE_REQUIRED',
      '找不到 Workspace 基礎模組'
    );
  }

  if (options.skip_schema_ensure !== true) {
    workspaceEnsureSchema_();
  }

  const ss =
    runtimeSpreadsheet_();

  let context =
    workspaceResolveContextByLineUid_(
      ss,
      lineUserId,
      options
    );

  if (
    !context.user &&
    options.skip_legacy_context_creation !== true &&
    !workspaceText_(options.workspace_id)
  ) {
    workspaceEnsureLegacyLandlordContext_(
      ss,
      lineUserId
    );
    context = workspaceResolveContextByLineUid_(
      ss,
      lineUserId,
      options
    );
  }

  if (!context.user) {
    return workspaceResult_(
      false,
      'REGISTRATION_REQUIRED',
      '請先建立或加入房東管理團隊'
    );
  }

  if (
    !workspaceIsActiveStatus_(
      context.user.account_status ||
      'active'
    )
  ) {
    return workspaceResult_(
      false,
      'USER_ACCOUNT_INACTIVE',
      '使用者帳號目前不是啟用狀態'
    );
  }

  if (
    !context.activeWorkspace ||
    !context.activeMembership
  ) {
    return workspaceResult_(
      false,
      'WORKSPACE_REQUIRED',
      '找不到目前管理團隊'
    );
  }

  const channelDenied =
    channelScope &&
    lineRequestChannelDenied_(
      context.activeWorkspace.workspace_id
    );

  if (channelDenied) {
    return channelDenied;
  }

  if (
    !workspaceIsActiveStatus_(
      context.activeWorkspace.account_status ||
      'active'
    )
  ) {
    return workspaceResult_(
      false,
      'WORKSPACE_INACTIVE',
      '目前管理團隊不是啟用狀態'
    );
  }

  if (
    !workspaceIsActiveStatus_(
      context.activeMembership.member_status ||
      'active'
    )
  ) {
    return workspaceResult_(
      false,
      'MEMBERSHIP_INACTIVE',
      '目前成員資格不是啟用狀態'
    );
  }

  if (
    options.require_onboarding ===
      true &&
    !workspaceOnboardingComplete_(
      context.activeWorkspace
        .onboarding_status
    )
  ) {
    return workspaceResult_(
      false,
      'ONBOARDING_REQUIRED',
      '請先完成管理團隊初始設定',
      {
        route:
          'onboarding',
        workspace:
          workspaceBuildWorkspaceView_(
            context.activeWorkspace
          )
      }
    );
  }

  const principals =
    workspaceLandlordResolvePrincipals_(
      ss,
      context
    );

  const principal =
    principals.length > 0
      ? principals[0]
      : null;

  if (
    !principal ||
    !principal.line_user_id
  ) {
    return workspaceResult_(
      false,
      'LEGACY_LANDLORD_IDENTITY_REQUIRED',
      '目前管理團隊尚未建立可供既有租務 API 使用的主要房東身份'
    );
  }

  const resolvedAccess = {
    success: true,
    line_user_id:
      lineUserId,
    user:
      context.user,
    workspace:
      context.activeWorkspace,
    membership:
      context.activeMembership,
    permissions:
      workspaceBuildPermissionView_(
        context.activeMembership
      ),
    principals:
      principals,
    principal:
      principal,
    principal_line_user_id:
      principal.line_user_id,
    principal_landlord_id:
      principal.landlord_id,
    delegated:
      principal.line_user_id !==
      lineUserId
  };

  if (typeof runtimeSnapshotSetContext_ === 'function') {
    runtimeSnapshotSetContext_(
      'workspace_access',
      accessCacheKey,
      resolvedAccess
    );
  }

  return resolvedAccess;
}


function workspaceLandlordLegacyParentMaps_() {
  let maps=typeof runtimeSnapshotGetContext_==='function'?runtimeSnapshotGetContext_('read_scope_parents','all'):null;
  if(!maps) {
    maps={};
    [['property_id','V2_properties'],['room_id','V2_rooms'],['contract_id','V2_contracts']].forEach(function(pair) {
      const map=Object.create(null);
      workspaceGetObjectsWithRow_(runtimeSpreadsheet_().getSheetByName(pair[1])).forEach(function(parent) {
        const id=workspaceText_(parent[pair[0]]);
        if(id) {if(!map[id]) map[id]=[];map[id].push(parent);}
      });
      maps[pair[0]]=map;
    });
    if(typeof runtimeSnapshotSetContext_==='function') runtimeSnapshotSetContext_('read_scope_parents','all',maps);
  }
  return maps;
}

function workspaceLandlordLegacyParentsMatchAccess_(row, access, parentMaps) {
  const workspaceId=workspaceText_(access.workspace.workspace_id).toUpperCase();
  const maps=parentMaps || workspaceLandlordLegacyParentMaps_();
  function foreign(record,fields) {
    return fields.some(function(field) {
      return (maps[field][workspaceText_(record[field])]||[]).some(function(parent) {
        const declared=workspaceText_(parent.workspace_id).toUpperCase();
        if(declared && declared!==workspaceId) return true;
        const next=field==='contract_id'?['property_id','room_id']:field==='room_id'?['property_id']:[];
        return foreign(parent,next);
      });
    });
  }
  return !foreign(row,['property_id','room_id','contract_id']);
}

function workspaceLandlordResolvePrincipals_(
  ss,
  context
) {
  const workspaceId =
    workspaceText_(
      context.activeWorkspace
        .workspace_id
    ).toUpperCase();

  const landlordsSheet =
    ss.getSheetByName(
      V2_WORKSPACE_SHEETS_
        .landlords
    );

  const usersSheet =
    ss.getSheetByName(
      V2_WORKSPACE_SHEETS_
        .users
    );

  const membersSheet =
    ss.getSheetByName(
      V2_WORKSPACE_SHEETS_
        .members
    );

  const landlords =
    workspaceGetObjectsWithRow_(
      landlordsSheet
    );

  const users =
    workspaceGetObjectsWithRow_(
      usersSheet
    );

  const members =
    workspaceGetObjectsWithRow_(
      membersSheet
    );

  const userMap = {};

  users.forEach(
    function (user) {
      userMap[
        workspaceText_(
          user.user_id
        )
      ] =
        user;
    }
  );

  const ownerMemberships =
    members
      .filter(
        function (membership) {
          return (
            workspaceText_(
              membership.workspace_id
            ).toUpperCase() ===
              workspaceId &&
            workspaceText_(
              membership.role
            ).toLowerCase() ===
              'owner' &&
            workspaceIsActiveStatus_(
              membership.member_status ||
              'active'
            )
          );
        }
      )
      .sort(
        function (a, b) {
          const primaryA =
            workspaceBoolean_(
              a.is_primary
            )
              ? 0
              : 1;

          const primaryB =
            workspaceBoolean_(
              b.is_primary
            )
              ? 0
              : 1;

          return (
            primaryA -
            primaryB
          );
        }
      );

  const ownerUserIds =
    ownerMemberships.map(
      function (membership) {
        return workspaceText_(
          membership.user_id
        );
      }
    );

  const workspaceCreatedBy =
    workspaceText_(
      context.activeWorkspace
        .created_by_user_id
    );

  const directRows =
    landlords.filter(
      function (landlord) {
        return (
          workspaceText_(
            landlord.workspace_id
          ).toUpperCase() ===
          workspaceId
        );
      }
    );

  const inferredRows =
    landlords.filter(
      function (landlord) {
        const declaredWorkspaceId =
          workspaceText_(landlord.workspace_id).toUpperCase();
        if (declaredWorkspaceId && declaredWorkspaceId !== workspaceId) {
          return false;
        }

        const landlordUserId =
          workspaceText_(
            landlord.landlord_user_id ||
            landlord.user_id
          );

        const landlordLineUid =
          workspaceText_(
            landlord.landlord_line_user_id ||
            landlord.line_user_id
          );

        const ownerLineMatch =
          ownerMemberships.some(
            function (membership) {
              const ownerUser =
                userMap[
                  workspaceText_(
                    membership.user_id
                  )
                ] || {};

              return (
                landlordLineUid &&
                landlordLineUid ===
                  workspaceText_(
                    ownerUser.line_user_id
                  )
              );
            }
          );

        return (
          ownerUserIds.indexOf(
            landlordUserId
          ) >= 0 ||
          (
            workspaceCreatedBy &&
            landlordUserId ===
              workspaceCreatedBy
          ) ||
          ownerLineMatch
        );
      }
    );

  const combined = [];
  const seen = {};

  directRows
    .concat(
      inferredRows
    )
    .forEach(
      function (landlord) {
        const key =
          workspaceText_(
            landlord.landlord_id
          ) ||
          workspaceText_(
            landlord.landlord_line_user_id ||
            landlord.line_user_id
          );

        if (
          key &&
          !seen[key]
        ) {
          seen[key] = true;
          combined.push(
            landlord
          );
        }
      }
    );

  const principals =
    combined.map(
      function (landlord) {
        const landlordUserId =
          workspaceText_(
            landlord.landlord_user_id ||
            landlord.user_id
          );

        const user =
          userMap[
            landlordUserId
          ] || {};

        const lineUserId =
          workspaceText_(
            landlord.landlord_line_user_id ||
            landlord.line_user_id ||
            user.line_user_id
          );

        let score = 0;

        if (
          landlordUserId &&
          landlordUserId ===
            workspaceCreatedBy
        ) {
          score += 100;
        }

        if (
          ownerUserIds.indexOf(
            landlordUserId
          ) >= 0
        ) {
          score += 80;
        }

        if (
          workspaceIsActiveStatus_(
            landlord.account_status ||
            'active'
          )
        ) {
          score += 30;
        }

        if (lineUserId) {
          score += 20;
        }

        return {
          landlord_id:
            workspaceText_(
              landlord.landlord_id
            ),
          landlord_name:
            workspaceText_(
              landlord.landlord_name ||
              landlord.name ||
              user.name
            ),
          landlord_user_id:
            landlordUserId,
          line_user_id:
            lineUserId,
          account_status:
            workspaceText_(
              landlord.account_status ||
              'active'
            ),
          score:
            score
        };
      }
    );

  if (principals.length === 0) {
    ownerMemberships.forEach(
      function (membership) {
        const user =
          userMap[
            workspaceText_(
              membership.user_id
            )
          ] || {};

        const lineUserId =
          workspaceText_(
            user.line_user_id ||
            membership.line_user_id
          );

        if (lineUserId) {
          principals.push({
            landlord_id:
              '',
            landlord_name:
              workspaceText_(
                user.name ||
                membership.display_name
              ),
            landlord_user_id:
              workspaceText_(
                user.user_id ||
                membership.user_id
              ),
            line_user_id:
              lineUserId,
            account_status:
              workspaceText_(
                user.account_status ||
                'active'
              ),
            score:
              50
          });
        }
      }
    );
  }

  principals.sort(
    function (a, b) {
      return (
        Number(
          b.score || 0
        ) -
        Number(
          a.score || 0
        )
      );
    }
  );

  return principals;
}


function workspaceLandlordCheckPolicy_(
  access,
  policy
) {
  policy =
    workspaceText_(
      policy || 'read'
    ).toLowerCase();

  const role =
    workspaceText_(
      access.membership.role
    ).toLowerCase();

  const permissions =
    access.permissions || {};

  if (policy === 'read') {
    return {
      success: true
    };
  }

  if (
    policy ===
    'message_write'
  ) {
    if (
      [
        'owner',
        'admin',
        'manager',
        'maintenance'
      ].indexOf(
        role
      ) >= 0
    ) {
      return {
        success: true
      };
    }

    return workspaceResult_(
      false,
      'PERMISSION_DENIED',
      '目前角色沒有處理房客訊息的權限'
    );
  }

  if (
    policy ===
    'payment_write'
  ) {
    if (
      workspaceBoolean_(
        permissions.can_approve_payment
      )
    ) {
      return {
        success: true
      };
    }

    return workspaceResult_(
      false,
      'PERMISSION_DENIED',
      '目前角色沒有付款確認或銷帳權限'
    );
  }

  if (
    policy ===
    'contract_write'
  ) {
    if (
      workspaceBoolean_(
        permissions.can_edit_contract
      )
    ) {
      return {
        success: true
      };
    }

    return workspaceResult_(
      false,
      'PERMISSION_DENIED',
      '目前角色沒有合約審核權限'
    );
  }

  return workspaceResult_(
    false,
    'UNKNOWN_ACCESS_POLICY',
    '不支援的 Workspace 存取政策'
  );
}


function workspaceLandlordAttachContext_(
  result,
  access
) {
  if (
    !result ||
    typeof result !==
      'object'
  ) {
    result =
      workspaceResult_(
        false,
        'INVALID_LEGACY_RESULT',
        '既有 API 回傳格式不正確'
      );
  }

  const contextView =
    workspaceLandlordBuildContextView_(
      access
    );

  result.workspace_context =
    contextView;

  if (
    result.data &&
    typeof result.data ===
      'object' &&
    !Array.isArray(
      result.data
    )
  ) {
    result.data.workspace_context =
      contextView;

    if (!result.data.workspace) {
      result.data.workspace =
        contextView.workspace;
    }

    if (!result.data.current_user) {
      result.data.current_user =
        contextView.current_user;
    }

    if (
      !result.data
        .current_membership
    ) {
      result.data.current_membership =
        contextView.current_membership;
    }

    if (!result.data.permissions) {
      result.data.permissions =
        contextView.permissions;
    }

    if (
      result.data.landlord &&
      typeof result.data.landlord ===
        'object'
    ) {
      result.data.landlord.workspace_id =
        contextView.workspace
          .workspace_id;

      result.data.landlord.workspace_name =
        contextView.workspace
          .workspace_name;

      result.data.landlord.current_role =
        contextView.current_membership
          .role;

      result.data.landlord.access_mode =
        contextView.access_mode;
    }
  }

  return result;
}


function workspaceLandlordBuildContextView_(
  access
) {
  return {
    workspace:
      workspaceBuildWorkspaceView_(
        access.workspace
      ),
    current_user:
      workspaceBuildUserView_(
        access.user
      ),
    current_membership:
      workspaceBuildMembershipView_(
        access.membership
      ),
    permissions:
      access.permissions || {},
    access_mode:
      access.delegated
        ? 'workspace_delegate'
        : 'legacy_landlord_identity',
    delegated:
      access.delegated === true,
    principal_landlord_id:
      access.principal_landlord_id ||
      '',
    principal_line_user_id:
      access.principal_line_user_id ||
      '',
    accessible_landlord_ids:
      access.principals.map(
        function (principal) {
          return (
            principal.landlord_id ||
            ''
          );
        }
      ).filter(
        function (value) {
          return Boolean(
            value
          );
        }
      )
  };
}


function workspaceLandlordLog_(
  access,
  action,
  success,
  detail
) {
  try {
    if (
      typeof workspaceWriteActivityLog_ ===
      'function'
    ) {
      workspaceWriteActivityLog_({
        workspace_id:
          access.workspace.workspace_id ||
          '',
        user_id:
          access.user.user_id ||
          '',
        membership_id:
          access.membership
            .membership_id ||
          '',
        line_user_id:
          access.line_user_id ||
          '',
        action:
          'workspace_' +
          action,
        target_type:
          'workspace',
        target_id:
          access.workspace.workspace_id ||
          '',
        result:
          success
            ? 'success'
            : 'failed',
        detail:
          'principal_line_user_id=' +
          (
            access.principal_line_user_id ||
            ''
          ) +
          ', delegated=' +
          (
            access.delegated
              ? 'true'
              : 'false'
          ) +
          (
            detail
              ? ', message=' +
                workspaceText_(
                  detail
                ).slice(
                  0,
                  300
                )
              : ''
          )
      });
    }

    if (
      typeof logLiffAccess_ ===
      'function'
    ) {
      logLiffAccess_({
        lineUserId:
          access.line_user_id ||
          '',
        userId:
          access.user.user_id ||
          '',
        role:
          'landlord',
        action:
          action,
        targetId:
          access.workspace.workspace_id ||
          '',
        result:
          success
            ? 'success'
            : 'failed',
        errorMessage:
          success
            ? ''
            : workspaceText_(
                detail
              ),
        notes:
          'workspace_delegate=' +
          (
            access.delegated
              ? 'true'
              : 'false'
          )
      });
    }
  } catch (error) {
    // 紀錄失敗不影響主要 API。
  }
}


// ==================================================
// workspace_id data migration
// ==================================================

/**
 * 將既有營運資料補上 workspace_id。
 *
 * 手動執行一次即可；可重複執行。
 * 不修改已經有 workspace_id 的資料。
 */
function migrateV2OperationalDataToWorkspaceIds() {
  workspaceEnsureSchema_();

  const ss =
    runtimeSpreadsheet_();

  const landlordsSheet =
    ss.getSheetByName(
      V2_WORKSPACE_SHEETS_
        .landlords
    );

  const landlordRows =
    workspaceGetObjectsWithRow_(
      landlordsSheet
    );

  const landlordIdMap = {};
  const lineUidMap = {};

  landlordRows.forEach(
    function (landlord) {
      const workspaceId =
        workspaceText_(
          landlord.workspace_id
        ).toUpperCase();

      if (!workspaceId) {
        return;
      }

      const landlordId =
        workspaceText_(
          landlord.landlord_id
        );

      const lineUserId =
        workspaceText_(
          landlord.landlord_line_user_id ||
          landlord.line_user_id
        );

      if (landlordId) {
        landlordIdMap[
          landlordId
        ] =
          workspaceId;
      }

      if (lineUserId) {
        lineUidMap[
          lineUserId
        ] =
          workspaceId;
      }
    }
  );

  const result = {
    success:
      true,
    updated_total:
      0,
    sheets:
      {}
  };

  V2_WORKSPACE_OPERATIONAL_SHEETS_
    .forEach(
      function (config) {
        const sheet =
          ss.getSheetByName(
            config.sheet_name
          );

        if (!sheet) {
          result.sheets[
            config.sheet_name
          ] = {
            exists:
              false,
            updated:
              0
          };

          return;
        }

        workspaceEnsureHeader_(
          sheet,
          'workspace_id'
        );

        const rows =
          workspaceGetObjectsWithRow_(
            sheet
          );

        let updated = 0;

        rows.forEach(
          function (row) {
            if (
              workspaceText_(
                row.workspace_id
              )
            ) {
              return;
            }

            let workspaceId = '';

            config.landlord_id_headers
              .some(
                function (header) {
                  const landlordId =
                    workspaceText_(
                      row[header]
                    );

                  if (
                    landlordId &&
                    landlordIdMap[
                      landlordId
                    ]
                  ) {
                    workspaceId =
                      landlordIdMap[
                        landlordId
                      ];

                    return true;
                  }

                  return false;
                }
              );

            if (!workspaceId) {
              config.landlord_line_headers
                .some(
                  function (header) {
                    const lineUserId =
                      workspaceText_(
                        row[header]
                      );

                    if (
                      lineUserId &&
                      lineUidMap[
                        lineUserId
                      ]
                    ) {
                      workspaceId =
                        lineUidMap[
                          lineUserId
                        ];

                      return true;
                    }

                    return false;
                  }
                );
            }

            if (!workspaceId) {
              return;
            }

            workspaceSetFirstExistingOrCreate_(
              sheet,
              row.__row_number,
              [
                'workspace_id'
              ],
              'workspace_id',
              workspaceId
            );

            updated++;
          }
        );

        result.sheets[
          config.sheet_name
        ] = {
          exists:
            true,
          rows:
            rows.length,
          updated:
            updated
        };

        result.updated_total +=
          updated;
      }
    );

  SpreadsheetApp.flush();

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
// Tests
// ==================================================

function testWorkspaceLandlordAccessContext() {
  const result =
    workspaceLandlordResolveAccess_(
      getRequiredScriptProperty_('TEST_LANDLORD_LINE_UID'),
      {
        require_onboarding:
          true
      }
    );

  const output =
    result.success
      ? workspaceLandlordBuildContextView_(
          result
        )
      : result;

  Logger.log(
    JSON.stringify(
      output,
      null,
      2
    )
  );

  return output;
}


function testWorkspaceLandlordHomeProxy() {
  const result =
    getWorkspaceLandlordHomeByLineUid_(
      getRequiredScriptProperty_('TEST_LANDLORD_LINE_UID')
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


/**
 * 驗證目前正式路由所呼叫的三個 compatibility wrapper。
 * 此測試刻意呼叫舊函式名稱，確認它們已轉入 Workspace Native。
 */
function testWorkspaceDashboardCompatibilityRoutes() {
  const lineUserId =
    getRequiredScriptProperty_('TEST_LANDLORD_LINE_UID');

  const result = {
    home:
      getWorkspaceLandlordHomeByLineUid_(
        lineUserId
      ),
    arrears:
      getWorkspaceLandlordArrearsByLineUid_(
        lineUserId
      ),
    tenants:
      getWorkspaceLandlordTenantsByLineUid_(
        lineUserId
      )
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
