/**
 * CMWebs V2 房客付款回報後端
 *
 * Code.gs 已有路由：
 * - tenant_payment_report_init
 * - tenant_payment_report_submit
 *
 * 此檔案只需新增到同一個 Apps Script 專案，儲存後重新部署。
 */

const V2_TENANT_PAYMENT_REPORT_SHEETS_ = {
  tenantBillView:
    'V2_tenant_bill_view',
  paymentReports:
    'V2_payment_reports'
};


function tenantPaymentReportResolveCanonicalContext_(
  lineUserId
) {
  const runtimeIdentity =
    resolveCanonicalTenantRuntimeByLineUid_(
      lineUserId,
      {
        include_bill_master:
          true,
        include_landlord_tenant_list_view:
          false
      }
    );

  if (
    !runtimeIdentity ||
    runtimeIdentity.success !== true
  ) {
    return tenantPaymentReportResult_(
      false,
      runtimeIdentity &&
      runtimeIdentity.code
        ? runtimeIdentity.code
        : 'TENANT_NOT_FOUND',
      runtimeIdentity &&
      runtimeIdentity.message
        ? runtimeIdentity.message
        : '查無房客資料，請先完成身份綁定'
    );
  }

  return tenantPaymentReportResult_(
    true,
    runtimeIdentity.code || 'OK',
    runtimeIdentity.message || '房客 runtime 身份解析成功',
    runtimeIdentity.data || {}
  );
}


function tenantPaymentReportBillMatchesCanonical_(
  row,
  canonical,
  lineUserId,
  options
) {
  row = row || {};
  canonical = canonical || {};
  options = options || {};

  lineUserId =
    String(
      lineUserId || ''
    ).trim();

  if (
    !lineUserId ||
    String(
      canonical.line_user_id || ''
    ).trim() !== lineUserId
  ) {
    return false;
  }

  const rowLineUserId =
    String(
      row.tenant_line_user_id ||
      row.tenant_line_uid ||
      row.line_user_id ||
      ''
    ).trim();

  if (
    (
      options.require_line_user_id === true &&
      rowLineUserId !== lineUserId
    ) ||
    (
      options.require_line_user_id !== true &&
      rowLineUserId &&
      rowLineUserId !== lineUserId
    )
  ) {
    return false;
  }

  return [
    'tenant_id',
    'contract_id',
    'room_id',
    'workspace_id'
  ].every(function (field) {
    const rowValue =
      String(
        row[field] || ''
      ).trim();
    const canonicalValue =
      String(
        canonical[field] || ''
      ).trim();

    if (
      field === 'contract_id' &&
      rowValue &&
      canonicalValue &&
      typeof v2CanonicalBillContractInLease_ === 'function' &&
      v2CanonicalBillContractInLease_(rowValue, canonical)
    ) {
      return true;
    }

    if (
      options.require_complete_identity === true
    ) {
      return Boolean(
        rowValue &&
        canonicalValue &&
        rowValue === canonicalValue
      );
    }

    return (
      !rowValue ||
      rowValue === canonicalValue
    );
  });
}


function tenantPaymentReportSelectionError_(
  code,
  message
) {
  const error = new Error(message || code);
  error.code = code;
  return error;
}


/**
 * 付款與銷帳金額必須以 V2_bills 為準。
 *
 * 舊資料可能只存在 V2_tenant_bill_view，因此僅在正式主表沒有相同
 * bill_id 時保留相容回退；相同 bill_id 的過期 view 不得覆蓋主表金額。
 */
function tenantPaymentReportCanonicalBillRows_(
  canonical,
  lineUserId,
  options
) {
  canonical = canonical || {};
  options = options || {};

  const rows = [];
  const masterBillIds = {};
  const localMasterBillCounts = {};
  const selectedBillIds = {};
  const viewCandidateBillIds = {};
  const masterBillCounts = {};
  const requestedBillKey =
    String(
      options.bill_id || ''
    ).trim().toUpperCase();
  const masterRows =
    Array.isArray(canonical.bill_rows)
      ? canonical.bill_rows
      : [];
  const viewRows =
    Array.isArray(canonical.tenant_bill_rows)
      ? canonical.tenant_bill_rows
      : [];

  Object.keys(
    canonical.bill_master_id_counts || {}
  ).forEach(function (key) {
    masterBillCounts[
      String(key || '').trim().toUpperCase()
    ] = Number(
      canonical.bill_master_id_counts[key] || 0
    );
  });

  masterRows.forEach(function (row) {
    const key =
      String(
        row && row.bill_id || ''
      ).trim().toUpperCase();

    if (key) {
      localMasterBillCounts[key] =
        (localMasterBillCounts[key] || 0) + 1;
    }
  });

  viewRows.forEach(function (row) {
    const key =
      String(
        row && row.bill_id || ''
      ).trim().toUpperCase();

    if (
      key &&
      tenantPaymentReportBillMatchesCanonical_(
        row,
        canonical,
        lineUserId,
        {
          require_line_user_id: true
        }
      )
    ) {
      viewCandidateBillIds[key] = true;
    }
  });

  masterRows.forEach(function (row) {
    const billId =
      String(
        row && row.bill_id || ''
      ).trim();

    if (!billId) {
      return;
    }

    const key = billId.toUpperCase();
    const masterCount = Math.max(
      Number(masterBillCounts[key] || 0),
      Number(localMasterBillCounts[key] || 0)
    );
    const matchesCanonical =
      tenantPaymentReportBillMatchesCanonical_(
        row,
        canonical,
        lineUserId,
        {
          require_complete_identity: true
        }
      );

    if (!matchesCanonical) {
      if (
        key === requestedBillKey ||
        viewCandidateBillIds[key]
      ) {
        throw tenantPaymentReportSelectionError_(
          masterCount > 1
            ? 'DUPLICATE_BILL_ID'
            : 'BILL_ID_SCOPE_CONFLICT',
          masterCount > 1
            ? '帳單編號存在重複資料'
            : '帳單編號與房客或 Workspace 範圍不一致'
        );
      }

      return;
    }

    if (masterCount > 1) {
      throw tenantPaymentReportSelectionError_(
        'DUPLICATE_BILL_ID',
        '帳單編號存在重複資料'
      );
    }

    masterBillIds[key] = true;

    if (selectedBillIds[key]) {
      return;
    }

    selectedBillIds[key] = true;
    rows.push(row);
  });

  viewRows.forEach(function (row) {
    const billId =
      String(
        row && row.bill_id || ''
      ).trim();

    if (!billId) {
      return;
    }

    const key = billId.toUpperCase();

    if (!viewCandidateBillIds[key]) {
      return;
    }

    const masterCount =
      Number(masterBillCounts[key] || 0);

    if (masterCount > 1) {
      throw tenantPaymentReportSelectionError_(
        'DUPLICATE_BILL_ID',
        '帳單編號存在重複資料'
      );
    }

    if (
      masterCount === 1 &&
      !masterBillIds[key]
    ) {
      throw tenantPaymentReportSelectionError_(
        'BILL_ID_SCOPE_CONFLICT',
        '帳單編號與房客或 Workspace 範圍不一致'
      );
    }

    if (
      masterBillIds[key] ||
      selectedBillIds[key]
    ) {
      return;
    }

    selectedBillIds[key] = true;
    rows.push(row);
  });

  if (
    requestedBillKey &&
    !masterBillIds[requestedBillKey] &&
    Number(masterBillCounts[requestedBillKey] || 0) > 0
  ) {
    const requestedCount =
      Number(masterBillCounts[requestedBillKey] || 0);

    throw tenantPaymentReportSelectionError_(
      requestedCount > 1
        ? 'DUPLICATE_BILL_ID'
        : 'BILL_ID_SCOPE_CONFLICT',
      requestedCount > 1
        ? '帳單編號存在重複資料'
        : '帳單編號與房客或 Workspace 範圍不一致'
    );
  }

  return rows;
}


function tenantPaymentReportBuildTenant_(canonical) {
  canonical = canonical || {};

  return {
    line_user_id:
      canonical.line_user_id || '',
    user_id:
      canonical.tenant_user_id || '',
    tenant_id:
      canonical.tenant_id || '',
    tenant_name:
      canonical.tenant_name || '',
    tenant_phone:
      canonical.tenant_phone || '',
    tenant_email:
      canonical.tenant_email || '',
    room_list:
      canonical.room_name || canonical.room_no || '',
    account_status:
      canonical.account_status || 'active',
    binding_status:
      canonical.binding_status || 'bound'
  };
}


/**
 * 房客付款回報頁初始化
 */
function getTenantPaymentReportInitByLineUid(
  lineUserId
) {
  const action =
    'tenant_payment_report_init';

  try {
    lineUserId =
      String(
        lineUserId || ''
      ).trim();

    if (!lineUserId) {
      return tenantPaymentReportResult_(
        false,
        'MISSING_LINE_UID',
        '缺少 LINE UID',
        {
          tenant: null,
          bills: [],
          reports: [],
          payment_account: null
        }
      );
    }

    const canonicalResult =
      tenantPaymentReportResolveCanonicalContext_(
        lineUserId
      );

    if (
      !canonicalResult ||
      canonicalResult.success !== true
    ) {
      return tenantPaymentReportResult_(
        false,
        canonicalResult &&
        canonicalResult.code
          ? canonicalResult.code
          : 'TENANT_NOT_FOUND',
        canonicalResult &&
        canonicalResult.message
          ? canonicalResult.message
          : '查無房客資料，請先完成身份綁定',
        {
          tenant: null,
          bills: [],
          reports: [],
          payment_account: null
        }
      );
    }

    const canonical =
      canonicalResult.data || {};
    const tenant =
      tenantPaymentReportBuildTenant_(canonical);
    const paymentAccount =
      tenantPaymentReportPaymentAccount_(
        canonical
      );

    const billRows =
      tenantPaymentReportCanonicalBillRows_(
        canonical,
        lineUserId
      );

    const bills =
      billRows
        .filter(function (row) {
          const billId =
            String(
              row.bill_id ||
              ''
            ).trim();

          const status =
            String(
              row.payment_status ||
              ''
            )
              .trim()
              .toLowerCase();

          return (
            billId &&
            status !== 'paid' &&
            !v2CanonicalBillIsVoided_(
              row
            )
          );
        })
        .map(
          tenantPaymentReportBuildBill_
        )
        .sort(function (a, b) {
          return String(
            b.bill_month || ''
          ).localeCompare(
            String(
              a.bill_month || ''
            )
          );
        });

    const reports =
      tenantPaymentReportGetReports_(
        tenant.tenant_id
      );

    tenantPaymentReportLogAccess_({
      lineUserId:
        lineUserId,
      userId:
        tenant.user_id || '',
      role:
        'tenant',
      action:
        action,
      targetId:
        tenant.tenant_id || '',
      result:
        'success',
      errorMessage:
        '',
      notes:
        'reportable_bills=' +
        bills.length +
        ', reports=' +
        reports.length
    });

    return tenantPaymentReportResult_(
      true,
      'OK',
      '查詢成功',
      {
        tenant:
          tenant,
        bills:
          bills,
        reports:
          reports,
        payment_account:
          paymentAccount
      }
    );

  } catch (error) {
    tenantPaymentReportLogAccess_({
      lineUserId:
        lineUserId || '',
      userId:
        '',
      role:
        'tenant',
      action:
        action,
      targetId:
        '',
      result:
        'failed',
      errorMessage:
        error.message
    });

    return tenantPaymentReportResult_(
      false,
      error && error.code
        ? error.code
        : 'SYSTEM_ERROR',
      error && error.code
        ? error.message
        : '系統錯誤：' + error.message,
      {
        tenant: null,
        bills: [],
        reports: [],
        payment_account: null
      }
    );
  }
}


function tenantPaymentReportPaymentAccount_(canonical) {
  if (typeof tenantBillsRuntimeDefaultPaymentAccount_ !== 'function') {
    return null;
  }

  try {
    return tenantBillsRuntimeDefaultPaymentAccount_(canonical) || null;
  } catch (error) {
    console.warn(
      '[tenant_payment_report_init] payment account unavailable',
      error && error.message ? error.message : error
    );
    return null;
  }
}


/**
 * 房客送出付款回報
 */
function submitTenantPaymentReportByLineUid_(
  lineUserId,
  billId,
  reportedLast5,
  reportedPaidDate,
  note
) {
  const action =
    'tenant_payment_report_submit';

  try {
    lineUserId =
      String(
        lineUserId || ''
      ).trim();

    billId =
      String(
        billId || ''
      ).trim();

    reportedLast5 =
      String(
        reportedLast5 || ''
      ).trim();

    reportedPaidDate =
      String(
        reportedPaidDate || ''
      ).trim();

    note =
      String(
        note || ''
      ).trim();

    if (!lineUserId) {
      return tenantPaymentReportResult_(
        false,
        'MISSING_LINE_UID',
        '缺少 LINE UID'
      );
    }

    if (!billId) {
      return tenantPaymentReportResult_(
        false,
        'MISSING_BILL_ID',
        '請選擇要回報的帳單'
      );
    }

    if (
      !/^\d{5}$/.test(
        reportedLast5
      )
    ) {
      return tenantPaymentReportResult_(
        false,
        'INVALID_LAST5',
        '請輸入正確的匯款後 5 碼'
      );
    }

    if (
      reportedPaidDate &&
      !/^\d{4}-\d{2}-\d{2}$/.test(
        reportedPaidDate
      )
    ) {
      return tenantPaymentReportResult_(
        false,
        'INVALID_PAID_DATE',
        '付款日期格式錯誤'
      );
    }

    if (
      note.length > 200
    ) {
      return tenantPaymentReportResult_(
        false,
        'NOTE_TOO_LONG',
        '備註最多 200 字'
      );
    }

    const canonicalResult =
      tenantPaymentReportResolveCanonicalContext_(
        lineUserId
      );

    if (
      canonicalResult.success !== true
    ) {
      return canonicalResult;
    }

    const canonical =
      canonicalResult.data || {};
    const tenantHome =
      canonical.tenant_home_rows &&
      canonical.tenant_home_rows[0]
        ? canonical.tenant_home_rows[0]
        : {};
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
      return tenantPaymentReportResult_(
        false,
        'ACCOUNT_NOT_ACTIVE',
        '帳號目前不是啟用狀態'
      );
    }

    const billRows =
      tenantPaymentReportCanonicalBillRows_(
        canonical,
        lineUserId,
        {
          bill_id: billId
        }
      );

    const bill =
      billRows.find(function (row) {
        return (
          String(
            row.bill_id ||
            ''
          ).trim() ===
            billId
        );
      });

    if (!bill) {
      return tenantPaymentReportResult_(
        false,
        'BILL_NOT_FOUND',
        '找不到指定帳單'
      );
    }

    if (
      v2CanonicalBillIsVoided_(
        bill
      )
    ) {
      return tenantPaymentReportResult_(
        false,
        'BILL_CANCELLED',
        '此帳單已取消，不可回報付款'
      );
    }

    const paymentStatus =
      String(
        bill.payment_status ||
        ''
      )
        .trim()
        .toLowerCase();

    if (paymentStatus === 'paid') {
      return tenantPaymentReportResult_(
        false,
        'BILL_ALREADY_PAID',
        '此帳單已繳清，不需要重複回報'
      );
    }

    const existingReport =
      tenantPaymentReportFindBlocking_(
        billId,
        canonical.tenant_id
      );

    if (existingReport) {
      return tenantPaymentReportResult_(
        false,
        'PAYMENT_REPORT_ALREADY_PENDING',
        '此帳單已有處理中的付款回報，請等待房東確認'
      );
    }

    const now =
      new Date();

    if (!reportedPaidDate) {
      reportedPaidDate =
        Utilities.formatDate(
          now,
          'Asia/Taipei',
          'yyyy-MM-dd'
        );
    }

    const landlordLineUserId =
      String(
        canonical.landlord_line_user_id ||
        ''
      ).trim();

    const report = {
      report_id:
        tenantPaymentReportMakeId_(),
      created_at:
        now,
      updated_at:
        now,

      landlord_id:
        canonical.landlord_id ||
        '',
      landlord_line_user_id:
        landlordLineUserId,

      tenant_id:
        canonical.tenant_id ||
        '',
      tenant_user_id:
        canonical.tenant_user_id ||
        '',
      tenant_line_user_id:
        canonical.line_user_id ||
        lineUserId,
      tenant_name:
        canonical.tenant_name ||
        '',

      room_id:
        bill.room_id ||
        '',
      room_name:
        bill.room_name ||
        canonical.room_name ||
        '',

      bill_id:
        bill.bill_id ||
        '',
      bill_month:
        bill.bill_month ||
        '',
      bill_total_amount:
        Number(
          bill.total_amount ||
          0
        ),

      reported_amount:
        Number(
          bill.total_amount ||
          0
        ),
      reported_last5:
        reportedLast5,
      reported_paid_date:
        reportedPaidDate,

      status:
        'pending',
      matched_payment_id:
        '',

      confirmed_at:
        '',
      confirmed_by:
        '',
      rejected_at:
        '',
      rejected_by:
        '',
      reject_reason:
        '',

      note:
        note
    };

    tenantPaymentReportAppend_(
      report
    );

    const noticeText =
      tenantPaymentReportNoticeText_(
        report
      );


    let pushResult = {
      success:
        false,

      message:
        '管理團隊通知模組尚未載入'
    };

    if (
      typeof workspaceNotifyTeam_ ===
      'function'
    ) {
      pushResult =
        workspaceNotifyTeam_({
          workspace_id:
            canonical.workspace_id ||
            '',

          landlord_id:
            report.landlord_id,

          event_type:
            'payment_report',

          title:
            '收到新的付款回報',

          body:
            noticeText,

          target_type:
            'payment_report',

          target_id:
            report.report_id,

          action_url:
            'https://cmwebssaas-sudo.github.io/cmwebs-liff/landlord-payment-report-review.html',

          severity:
            'info',

          source:
            'tenant_payment_report',

          fallback_line_user_id:
            landlordLineUserId,

          metadata: {
            tenant_id:
              report.tenant_id,

            tenant_name:
              report.tenant_name,

            room_name:
              report.room_name,

            bill_id:
              report.bill_id,

            bill_month:
              report.bill_month
          }
        });

    } else if (
      landlordLineUserId &&
      typeof pushLineTextMessage_ ===
        'function'
    ) {
      pushResult =
        pushLineTextMessage_(
          landlordLineUserId,
          noticeText,
          '',
          canonical.workspace_id
        );
    }

    tenantPaymentReportLogAccess_({
      lineUserId:
        lineUserId,
      userId:
        report.tenant_user_id ||
        '',
      role:
        'tenant',
      action:
        action,
      targetId:
        report.report_id,
      result:
        'success',
      errorMessage:
        '',
      notes:
        'bill_id=' +
        billId
    });

    return tenantPaymentReportResult_(
      true,
      'OK',
      '付款回報已送出，請等待房東確認',
      {
        report_id:
          report.report_id,
        bill_id:
          report.bill_id,
        bill_month:
          report.bill_month,
        reported_last5:
          report.reported_last5,
        reported_paid_date:
          report.reported_paid_date,
        status:
          report.status,
        landlord_notification_success:
          Boolean(
            pushResult &&
            (
              pushResult.success ===
                true ||
              (
                pushResult.data &&
                (
                  pushResult.data.sent_count >
                    0 ||
                  pushResult.data.preference_enabled ===
                    false
                )
              )
            )
          ),

        team_notification:
          pushResult &&
          pushResult.data
            ? pushResult.data
            : pushResult
      }
    );

  } catch (error) {
    tenantPaymentReportLogAccess_({
      lineUserId:
        lineUserId || '',
      userId:
        '',
      role:
        'tenant',
      action:
        action,
      targetId:
        billId || '',
      result:
        'failed',
      errorMessage:
        error.message
    });

    return tenantPaymentReportResult_(
      false,
      error && error.code
        ? error.code
        : 'SYSTEM_ERROR',
      error && error.code
        ? error.message
        : '系統錯誤：' + error.message
    );
  }
}


function tenantPaymentReportBuildBill_(
  row
) {
  return {
    line_user_id:
      row.line_user_id,
    user_id:
      row.user_id,
    tenant_id:
      row.tenant_id,
    tenant_name:
      row.tenant_name,
    room_id:
      row.room_id,
    room_name:
      row.room_name,
    bill_id:
      row.bill_id,
    bill_month:
      row.bill_month,
    due_date:
      row.due_date,
    rent_amount:
      Number(
        row.rent_amount ||
        0
      ),
    management_fee:
      Number(
        row.management_fee ||
        0
      ),
    electricity_amount:
      Number(
        row.electricity_amount ||
        0
      ),
    equipment_amount:
      Number(
        row.equipment_amount ||
        0
      ),
    other_amount:
      Number(
        row.other_amount ||
        0
      ),
    discount_amount:
      Number(
        row.discount_amount ||
        0
      ),
    total_amount:
      Number(
        row.total_amount ||
        0
      ),
    bill_status:
      row.bill_status,
    payment_status:
      row.payment_status,
    sent_status:
      row.sent_status,
    updated_at:
      row.updated_at
  };
}


function tenantPaymentReportGetReports_(
  tenantId
) {
  tenantId =
    String(
      tenantId || ''
    ).trim();

  if (!tenantId) {
    return [];
  }

  const ss =
    runtimeSpreadsheet_();

  const sheet =
    ss.getSheetByName(
      V2_TENANT_PAYMENT_REPORT_SHEETS_
        .paymentReports
    );

  if (!sheet) {
    return [];
  }

  return getSheetObjects_(
    V2_TENANT_PAYMENT_REPORT_SHEETS_
      .paymentReports
  )
    .filter(function (row) {
      return (
        String(
          row.tenant_id ||
          ''
        ).trim() ===
        tenantId
      );
    })
    .map(function (row) {
      return {
        report_id:
          row.report_id,
        created_at:
          row.created_at,
        updated_at:
          row.updated_at,

        landlord_id:
          row.landlord_id,
        landlord_line_user_id:
          row.landlord_line_user_id,

        tenant_id:
          row.tenant_id,
        tenant_user_id:
          row.tenant_user_id,
        tenant_line_user_id:
          row.tenant_line_user_id,
        tenant_name:
          row.tenant_name,

        room_id:
          row.room_id,
        room_name:
          row.room_name,

        bill_id:
          row.bill_id,
        bill_month:
          row.bill_month,
        bill_total_amount:
          Number(
            row.bill_total_amount ||
            0
          ),

        reported_amount:
          Number(
            row.reported_amount ||
            0
          ),
        reported_last5:
          row.reported_last5,
        reported_paid_date:
          row.reported_paid_date,

        status:
          row.status,
        matched_payment_id:
          row.matched_payment_id,

        confirmed_at:
          row.confirmed_at,
        confirmed_by:
          row.confirmed_by,
        rejected_at:
          row.rejected_at,
        rejected_by:
          row.rejected_by,
        reject_reason:
          row.reject_reason,

        note:
          row.note
      };
    })
    .sort(function (a, b) {
      const aTime =
        new Date(
          a.updated_at ||
          a.created_at ||
          0
        ).getTime();

      const bTime =
        new Date(
          b.updated_at ||
          b.created_at ||
          0
        ).getTime();

      return bTime - aTime;
    });
}


function tenantPaymentReportFindBlocking_(
  billId,
  tenantId
) {
  billId =
    String(
      billId || ''
    ).trim();

  tenantId =
    String(
      tenantId || ''
    ).trim();

  if (
    !billId ||
    !tenantId
  ) {
    return null;
  }

  const ss =
    runtimeSpreadsheet_();

  const sheet =
    ss.getSheetByName(
      V2_TENANT_PAYMENT_REPORT_SHEETS_
        .paymentReports
    );

  if (!sheet) {
    return null;
  }

  return getSheetObjects_(
    V2_TENANT_PAYMENT_REPORT_SHEETS_
      .paymentReports
  ).find(function (row) {
    const status =
      String(
        row.status || ''
      )
        .trim()
        .toLowerCase();

    return (
      String(
        row.bill_id || ''
      ).trim() ===
        billId &&
      String(
        row.tenant_id || ''
      ).trim() ===
        tenantId &&
      [
        'pending',
        'approved',
        'confirmed',
        'settled',
        'payment_reported'
      ].indexOf(status) >= 0
    );
  }) || null;
}


function tenantPaymentReportAppend_(
  report
) {
  const sheet =
    tenantPaymentReportEnsureSheet_();

  const headers =
    sheet
      .getRange(
        1,
        1,
        1,
        sheet.getLastColumn()
      )
      .getValues()[0]
      .map(function (header) {
        return String(
          header || ''
        ).trim();
      });

  const row =
    headers.map(function (header) {
      return (
        report[header] !==
        undefined
          ? report[header]
          : ''
      );
    });

  sheet.appendRow(row);
}


function tenantPaymentReportEnsureSheet_() {
  const ss =
    runtimeSpreadsheet_();

  let sheet =
    ss.getSheetByName(
      V2_TENANT_PAYMENT_REPORT_SHEETS_
        .paymentReports
    );

  const headers = [
    'report_id',
    'created_at',
    'updated_at',

    'landlord_id',
    'landlord_line_user_id',

    'tenant_id',
    'tenant_user_id',
    'tenant_line_user_id',
    'tenant_name',

    'room_id',
    'room_name',

    'bill_id',
    'bill_month',
    'bill_total_amount',

    'reported_amount',
    'reported_last5',
    'reported_paid_date',

    'status',
    'matched_payment_id',

    'confirmed_at',
    'confirmed_by',
    'rejected_at',
    'rejected_by',
    'reject_reason',

    'note'
  ];

  if (!sheet) {
    sheet =
      ss.insertSheet(
        V2_TENANT_PAYMENT_REPORT_SHEETS_
          .paymentReports
      );

    sheet
      .getRange(
        1,
        1,
        1,
        headers.length
      )
      .setValues([
        headers
      ]);

    return sheet;
  }

  const lastColumn =
    Math.max(
      sheet.getLastColumn(),
      1
    );

  const existingHeaders =
    sheet
      .getRange(
        1,
        1,
        1,
        lastColumn
      )
      .getValues()[0]
      .map(function (header) {
        return String(
          header || ''
        ).trim();
      });

  if (
    existingHeaders.every(
      function (header) {
        return header === '';
      }
    )
  ) {
    sheet
      .getRange(
        1,
        1,
        1,
        headers.length
      )
      .setValues([
        headers
      ]);

    return sheet;
  }

  headers.forEach(function (header) {
    if (
      existingHeaders.indexOf(
        header
      ) === -1
    ) {
      const column =
        sheet.getLastColumn() +
        1;

      sheet
        .getRange(
          1,
          column
        )
        .setValue(
          header
        );

      existingHeaders.push(
        header
      );
    }
  });

  return sheet;
}


function tenantPaymentReportNoticeText_(
  report
) {
  return [
    '【CMWebs 付款回報】',
    '',
    '房客已送出付款回報，請確認是否入帳。',
    '',
    '房客：' +
      (
        report.tenant_name ||
        '-'
      ),
    '房號：' +
      (
        report.room_name ||
        '-'
      ),
    '帳單月份：' +
      (
        report.bill_month ||
        '-'
      ),
    '帳單金額：NT$ ' +
      Math.round(
        Number(
          report.bill_total_amount ||
          0
        )
      ).toLocaleString(
        'zh-TW'
      ),
    '匯款後 5 碼：' +
      (
        report.reported_last5 ||
        '-'
      ),
    '付款日期：' +
      (
        report.reported_paid_date ||
        '-'
      ),
    '',
    '狀態：待房東確認'
  ].join('\n');
}


function tenantPaymentReportMakeId_() {
  return (
    'PR-' +
    Utilities.formatDate(
      new Date(),
      'Asia/Taipei',
      'yyyyMMddHHmmss'
    ) +
    '-' +
    Math.floor(
      1000 +
      Math.random() * 9000
    )
  );
}


function tenantPaymentReportResult_(
  success,
  code,
  message,
  data
) {
  return {
    success:
      success === true,
    code:
      code || '',
    message:
      message || '',
    data:
      data === undefined
        ? null
        : data
  };
}


function tenantPaymentReportLogAccess_(
  payload
) {
  if (
    typeof logLiffAccess_ ===
    'function'
  ) {
    try {
      logLiffAccess_(
        payload
      );
    } catch (error) {
      // 存取紀錄失敗不影響主流程。
    }
  }
}


/**
 * 測試：建立或補齊 V2_payment_reports
 */
function testEnsureV2PaymentReportsSheet() {
  const sheet =
    tenantPaymentReportEnsureSheet_();

  Logger.log(
    JSON.stringify({
      success: true,
      sheet_name:
        sheet.getName(),
      last_column:
        sheet.getLastColumn()
    })
  );

  return {
    success: true,
    sheet_name:
      sheet.getName(),
    last_column:
      sheet.getLastColumn()
  };
}


/**
 * 測試：付款回報初始化
 */
function testTenantPaymentReportInit() {
  const result =
    getTenantPaymentReportInitByLineUid(
      getRequiredScriptProperty_('TEST_TENANT_LINE_UID')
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
