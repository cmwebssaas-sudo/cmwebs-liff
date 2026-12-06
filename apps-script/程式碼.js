function getRequiredScriptProperty_(key) {
  const propertyKey = String(key || '').trim();
  if (!propertyKey) {
    throw new Error('Script Property key is required');
  }
  const value = PropertiesService
    .getScriptProperties()
    .getProperty(propertyKey);
  if (value === null || value === '') {
    throw new Error(
      'Missing required Script Property: ' + propertyKey
    );
  }
  return value;
}

// === 綠界金鑰設定區 ===
// 正式憑證只允許由 Script Properties 提供
function getEcpayConfig_() {
  return {
    merchantId:
      getRequiredScriptProperty_(
        'ECPAY_MERCHANT_ID'
      ),
    hashKey:
      getRequiredScriptProperty_(
        'ECPAY_HASH_KEY'
      ),
    hashIv:
      getRequiredScriptProperty_(
        'ECPAY_HASH_IV'
      )
  };
}

function repairRouteAuthError_(code, message) {
  return {
    success: false,
    code: code,
    message: message,
    data: { tickets: [] }
  };
}


function repairRouteDoGetRejected_() {
  return repairRouteAuthError_(
    'AUTH_METHOD_REQUIRED',
    '報修工單 action 必須使用已驗證的 POST bridge'
  );
}


function repairRouteIsAction_(action) {
  return (
    action === 'tenant_repair_tickets_init' ||
    action === 'landlord_repair_tickets_init' ||
    action === 'landlord_repair_ticket_update' ||
    (typeof repairDispatchIsAction_ === 'function' && repairDispatchIsAction_(action))
  );
}


function repairRouteDecodeFormBody_(body) {
  const request = {};
  const raw = String(body || '').replace(/^\?/, '');
  if (!raw) return request;

  raw.split('&').forEach(function(pair) {
    if (!pair) return;
    const separator = pair.indexOf('=');
    const rawKey = separator === -1 ? pair : pair.slice(0, separator);
    const rawValue = separator === -1 ? '' : pair.slice(separator + 1);
    let key = '';
    let value = '';
    try {
      key = decodeURIComponent(rawKey.replace(/\+/g, ' '));
      value = decodeURIComponent(rawValue.replace(/\+/g, ' '));
    } catch (_) {
      return;
    }
    if (key) request[key] = value;
  });
  return request;
}


function repairRouteQueryAction_(e) {
  const query = e && e.queryString ? e.queryString : '';
  const request = repairRouteDecodeFormBody_(query);
  return String(request.action || request.v2_action || '').trim();
}


function repairRouteRequestFromPostBody_(e) {
  const raw =
    e && e.postData && typeof e.postData.contents === 'string'
      ? e.postData.contents
      : '';
  let request = null;

  if (raw) {
    try {
      request = JSON.parse(raw);
    } catch (_) {
      request = repairRouteDecodeFormBody_(raw);
    }
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      request = null;
    }
    const action = String(request && (request.action || request.v2_action) || '').trim();
    if (repairRouteIsAction_(action)) {
      return {
        handled: true,
        success: true,
        action: action,
        request: request
      };
    }
  }

  if (repairRouteIsAction_(repairRouteQueryAction_(e))) {
    return {
      handled: true,
      success: false,
      code: 'AUTH_METHOD_REQUIRED',
      message: '報修工單 action 必須在 POST body 提供已驗證的 credentials',
      request: null
    };
  }
  return { handled: false, success: false, request: null };
}


function dispatchRepairPostRoute_(action, request) {
  if (typeof repairDispatchIsAction_ === 'function' && repairDispatchIsAction_(action)) return repairDispatchRoute_(action, request || {});
  if (action === 'tenant_repair_tickets_init') {
    return dispatchTenantRepairTicketsInit_(request || {});
  }
  if (
    action === 'landlord_repair_tickets_init' ||
    action === 'landlord_repair_ticket_update'
  ) {
    return dispatchLandlordRepairRoute_(action, request || {});
  }
  return repairRouteAuthError_('INVALID_ACTION', '不支援的報修工單 action');
}


function resolveTenantRepairRoutePrincipal_(parameter) {
  const request = parameter || {};
  const sessionToken = String(request.tenant_session_token || '').trim();
  const idToken = String(request.id_token || '').trim();
  let verified;

  if (!sessionToken && !idToken) {
    return repairRouteAuthError_('AUTH_REQUIRED', '請提供已驗證的房客 LIFF session');
  }
  if (sessionToken) {
    if (typeof verifyTenantLiffSessionToken_ !== 'function') {
      return repairRouteAuthError_('TENANT_REPAIR_AUTH_MODULE_REQUIRED', '找不到房客 LIFF session 驗證模組');
    }
    try {
      verified = verifyTenantLiffSessionToken_(sessionToken);
    } catch (_) {
      return repairRouteAuthError_('AUTH_REQUIRED', '房客 LIFF session 驗證失敗');
    }
  } else {
    if (typeof tenantLiffSigningVerifyIdTokenClaims_ !== 'function') {
      return repairRouteAuthError_('TENANT_REPAIR_AUTH_MODULE_REQUIRED', '找不到房客 ID token 驗證模組');
    }
    try {
      verified = tenantLiffSigningVerifyIdTokenClaims_(idToken);
    } catch (_) {
      return repairRouteAuthError_('AUTH_REQUIRED', '房客 ID token 驗證失敗');
    }
  }
  if (!verified || verified.success !== true) {
    return verified || repairRouteAuthError_('AUTH_REQUIRED', '房客驗證失敗');
  }

  const claims = verified.data || {};
  const lineUserId = String(claims.line_sub || claims.sub || '').trim();
  if (!lineUserId) {
    return repairRouteAuthError_('AUTH_REQUIRED', '房客驗證結果缺少身份');
  }
  if (typeof resolveCanonicalTenantRuntimeByLineUid_ !== 'function') {
    return repairRouteAuthError_('TENANT_REPAIR_AUTH_MODULE_REQUIRED', '找不到房客身份解析模組');
  }
  const canonical = resolveCanonicalTenantRuntimeByLineUid_(lineUserId);
  if (!canonical || canonical.success !== true) {
    return canonical || repairRouteAuthError_('AUTH_REQUIRED', '無法解析房客身份');
  }
  return {
    success: true,
    code: 'OK',
    message: '',
    data: {
      principal_line_user_id: lineUserId,
      canonical: canonical.data || {}
    }
  };
}


function dispatchTenantRepairTicketsInit_(parameter) {
  const principal = resolveTenantRepairRoutePrincipal_(parameter);
  if (!principal || principal.success !== true) return principal;
  return invokeTenantRepairRoute_(principal.data, parameter || {});
}


function resolveLandlordRepairRoutePrincipal_(parameter) {
  const request = parameter || {};
  if (!String(request.landlord_session_token || '').trim()) {
    return repairRouteAuthError_('AUTH_REQUIRED', '請提供房東登入 session');
  }
  if (typeof resolveLandlordPrincipal_ !== 'function') {
    return repairRouteAuthError_('LANDLORD_REPAIR_AUTH_MODULE_REQUIRED', '找不到房東 session 驗證模組');
  }
  const principal = resolveLandlordPrincipal_(request, { require_onboarding: true });
  if (!principal || principal.success !== true) {
    return principal || repairRouteAuthError_('AUTH_REQUIRED', '房東驗證失敗');
  }
  if (!String(principal.data && principal.data.principal_line_user_id || '').trim()) {
    return repairRouteAuthError_('AUTH_REQUIRED', '房東驗證結果缺少身份');
  }
  return principal;
}


function dispatchLandlordRepairRoute_(action, parameter) {
  const request = parameter || {};
  const principal = resolveLandlordRepairRoutePrincipal_(request);
  if (!principal || principal.success !== true) return principal;
  const lineUserId = principal.data.principal_line_user_id;

  if (action === 'landlord_repair_tickets_init') {
    return getWorkspaceLandlordRepairTicketsInitByLineUid_(lineUserId, {
      room_id: request.room_id || '',
      status: request.status || ''
    });
  }
  if (action === 'landlord_repair_ticket_update') {
    return updateWorkspaceLandlordRepairTicketByLineUid_(
      lineUserId,
      request.ticket_id || '',
      {
        status: request.status || '',
        public_reply: request.public_reply || '',
        responsibility_party: request.responsibility_party || '',
        estimated_cost: request.estimated_cost || '',
        actual_cost: request.actual_cost || ''
      }
    );
  }
  return repairRouteAuthError_('INVALID_ACTION', '不支援的報修工單 action');
}


function bankReceiptIsAction_(action) {
  return action === 'landlord_bank_receipts_init' || action === 'landlord_bank_receipt_confirm';
}

function bankReceiptPostRequest_(e) {
  const raw = e && e.postData && e.postData.contents || '';
  let request;
  try { request = JSON.parse(raw); } catch (_) { request = repairRouteDecodeFormBody_(raw); }
  const action = String(request && (request.action || request.v2_action) || '').trim();
  if (bankReceiptIsAction_(action)) return { handled: true, action: action, request: request };
  const query = repairRouteDecodeFormBody_(e && e.queryString || '');
  if (bankReceiptIsAction_(query.action || query.v2_action)) return { handled: true, action: query.action || query.v2_action, request: {} };
  return { handled: false };
}

function doGet(e) {
  const output = dispatchV2Get_(e);
  return typeof readReplicaAfterResponse_ === 'function'
    ? readReplicaAfterResponse_(String(e && e.parameter && e.parameter.v2_action || ''), output)
    : output;
}

function dispatchV2Get_(e) {
  e = e || { parameter: {} };

  const v2Action = e.parameter.v2_action || '';
  const callback = e.parameter.callback || '';
  const bridge = e.parameter.bridge || '';
  const requestId = e.parameter.request_id || '';
  let lineUserId =
    e.parameter.line_user_id || '';

  if (['commercial_billing_init','commercial_billing','commercial_billing_retry_provisioning','commercial_billing_workspace_mode','commercial_billing_link_line'].indexOf(v2Action) >= 0) {
    return ContentService.createTextOutput(JSON.stringify({success:false,code:'POST_REQUIRED',message:'請使用安全登入頁送出'})).setMimeType(ContentService.MimeType.JSON);
  }

  if (bankReceiptIsAction_(v2Action)) {
    return jsonOutput_(bankReceiptError_('POST_REQUIRED', '入帳通知需使用已驗證的 POST'), callback);
  }

  // Native tenant-contract exchanges authenticate by their short-lived
  // exchange credentials before any general LIFF identity resolution.
  if (v2Action === 'tenant_contract_auth_status') {
    return jsonOutput_(
      tenantLiffSigningReadExchange_(
        requestId,
        e.parameter.poll_secret || ''
      ),
      callback
    );
  }

  if (v2Action === 'tenant_contract_invite_auth_status') {
    return jsonOutput_(
      tenantLiffSigningReadInviteExchange_(
        requestId,
        e.parameter.poll_secret || ''
      ),
      callback
    );
  }

  if (v2Action === 'tenant_contract_artifact_upload_status') {
    return jsonOutput_(
      tenantContractArtifactReadExchange_(
        requestId,
        e.parameter.poll_secret || ''
      ),
      callback
    );
  }

  if (v2Action === 'tenant_contract_sign_status') {
    return jsonOutput_(
      tenantContractSigningReadExchange_(
        requestId,
        e.parameter.poll_secret || ''
      ),
      callback
    );
  }

  if (v2Action === 'landlord_contract_initiated_status') {
    return jsonOutput_(
      landlordInitiatedContractReadExchange_(
        e.parameter.operation || '',
        requestId,
        e.parameter.poll_secret || ''
      ),
      callback
    );
  }

  if (v2Action === 'landlord_contract_signing_review_auth_status') {
    return jsonOutput_(
      landlordContractSigningReviewReadAuthExchange_(
        requestId,
        e.parameter.poll_secret || ''
      ),
      callback
    );
  }

  if (v2Action === 'landlord_contract_signing_reviews_fetch_status') {
    return jsonOutput_(
      landlordContractSigningReviewReadResultExchange_(
        'list',
        requestId,
        e.parameter.poll_secret || ''
      ),
      callback
    );
  }

  if (v2Action === 'landlord_contract_signing_review_update_status') {
    return jsonOutput_(
      landlordContractSigningReviewReadResultExchange_(
        'update',
        requestId,
        e.parameter.poll_secret || ''
      ),
      callback
    );
  }

  if (
    v2Action === 'tenant_repair_tickets_init' ||
    v2Action === 'landlord_repair_tickets_init' ||
    v2Action === 'landlord_repair_ticket_update' ||
    (typeof repairDispatchIsAction_ === 'function' && repairDispatchIsAction_(v2Action))
  ) {
    runtimeSnapshotBegin_(v2Action);
    const result = repairRouteDoGetRejected_();
    if (bridge === '1') return htmlBridgeOutput_(result, requestId);
    return jsonOutput_(result, callback);
  }

  if ([
    'landlord_contract_initiated_init',
    'landlord_contract_initiate_new',
    'landlord_contract_initiate_renewal',
    'landlord_contract_initiate_renewal_direct',
    'landlord_contract_renewal_draft_update',
    'landlord_contract_renewal_review_confirm',
    'landlord_contract_checkout_init',
    'landlord_contract_checkout_settlement_init',
    'landlord_contract_checkout_settlement_preview',
    'landlord_contract_checkout_complete',
    'landlord_contract_checkout_evidence_upload',
    'landlord_contract_paper_backfill',
    'landlord_tenant_initial_meter_init',
    'landlord_tenant_initial_meter_save',
    'landlord_contract_paper_signing_document',
    'landlord_contract_paper_signing_upload',
    'landlord_contract_invite_cancel',
    'landlord_contract_invite_reissue'
  ].indexOf(v2Action) >= 0) {
    return jsonOutput_(
      landlordInitiatedContractError_(
        'LANDLORD_INITIATED_CONTRACT_POST_REQUIRED',
        '房東發起合約必須使用已驗證的 POST session'
      ),
      callback
    );
  }

  const channelGate = lineRequestChannelGate_(v2Action, e.parameter);
  if (channelGate) {
    if (bridge === '1') return htmlBridgeOutput_(channelGate, requestId);
    return jsonOutput_(channelGate, callback);
  }

  const verifiedLineAction = lineRequestNeedsIdentity_(v2Action) ||
    lineRequestTenantReadNeedsIdentity_(v2Action, e.parameter);
  if (verifiedLineAction) {
    const identity = resolveVerifiedLineRequestIdentity_(e.parameter);
    if (!identity.success) {
      if (bridge === '1') return htmlBridgeOutput_(identity, requestId);
      return jsonOutput_(identity, callback);
    }
    lineUserId = identity.data.sub;
    if (/^landlord_/.test(v2Action) && typeof lineMenuSyncLandlord_ === 'function') lineMenuSyncLandlord_(lineUserId);
  }

  runtimeSnapshotBegin_(v2Action);

  const channelDenied = verifiedLineAction && /^tenant_/.test(v2Action)
    ? lineTenantChannelDenied_(lineUserId)
    : null;
  if (channelDenied) {
    if (bridge === '1') return htmlBridgeOutput_(channelDenied, requestId);
    return jsonOutput_(channelDenied, callback);
  }

  try {
    if (!verifiedLineAction) {
      lineUserId =
        resolveTenantRequestLineUserId_(
          e,
          v2Action,
          lineUserId
        );
    }
  } catch (error) {
    const result = {
      success: false,
      code:
        'TEST_TENANT_IDENTITY_NOT_CONFIGURED',
      message:
        '測試房客身份尚未設定',
      data: null
    };

    if (bridge === '1') {
      return htmlBridgeOutput_(
        result,
        requestId
      );
    }

    return jsonOutput_(
      result,
      callback
    );
  }

  // ==================================================
  // V2 LIFF API Routes
  // ==================================================

  // --------------------------------------------------
  // 房客首次登入／手機號碼綁定
  // --------------------------------------------------

  if (v2Action === 'tenant_binding_status') {
    const result =
      getTenantBindingStatusByLineUid_(
        lineUserId
      );

    if (bridge === '1') {
      return htmlBridgeOutput_(
        result,
        requestId
      );
    }

    return jsonOutput_(
      result,
      callback
    );
  }

  if (v2Action === 'tenant_bind_submit') {
    const phoneNumber =
      e.parameter.phone_number ||
      e.parameter.phone ||
      '';

    const result =
      bindTenantByLineUid_(
        lineUserId,
        phoneNumber
      );

    if (bridge === '1') {
      return htmlBridgeOutput_(
        result,
        requestId
      );
    }

    return jsonOutput_(
      result,
      callback
    );
  }

  // --------------------------------------------------
  // 房東註冊／Workspace 團隊管理入口
  // --------------------------------------------------

  if (v2Action === 'landlord_entry_status') {
    const result =
      getLandlordEntryStatusByLineUid_(
        lineUserId
      );

    if (bridge === '1') {
      return htmlBridgeOutput_(
        result,
        requestId
      );
    }

    return jsonOutput_(
      result,
      callback
    );
  }

  if (['landlord_register_submit','commercial_registration_email_request','commercial_registration_email_verify','commercial_registration_line'].indexOf(v2Action) >= 0) {
    const result = workspaceResult_(false, 'POST_REQUIRED', '建立帳號需使用驗證身分的 POST');
    return bridge === '1' ? htmlBridgeOutput_(result, requestId) : jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_onboarding_init') {
    const result =
      getLandlordOnboardingInitByLineUid_(
        lineUserId
      );

    if (bridge === '1') {
      return htmlBridgeOutput_(
        result,
        requestId
      );
    }

    return jsonOutput_(
      result,
      callback
    );
  }

  if (v2Action === 'landlord_onboarding_save') {
    const step =
      e.parameter.step || '';

    const payload = {
      bank_code:
        e.parameter.bank_code || '',
      bank_name:
        e.parameter.bank_name || '',
      branch_name:
        e.parameter.branch_name || '',
      bank_account:
        e.parameter.bank_account || '',
      bank_account_name:
        e.parameter.bank_account_name || '',
      payment_note:
        e.parameter.payment_note || '',

      property_name:
        e.parameter.property_name || '',
      city:
        e.parameter.city || '',
      district:
        e.parameter.district || '',
      property_address:
        e.parameter.property_address || '',
      property_type:
        e.parameter.property_type || '',

      room_name:
        e.parameter.room_name || '',
      rent_amount:
        e.parameter.rent_amount || '',
      management_fee:
        e.parameter.management_fee || '',
      electricity_fee_rate:
        e.parameter.electricity_fee_rate || '',
      equipment_fee_rate:
        e.parameter.equipment_fee_rate || '',
      payment_day:
        e.parameter.payment_day || '',
      deposit_months:
        e.parameter.deposit_months || ''
    };

    const result =
      saveLandlordOnboardingStepByLineUid_(
        lineUserId,
        step,
        payload
      );

    if (bridge === '1') {
      return htmlBridgeOutput_(
        result,
        requestId
      );
    }

    return jsonOutput_(
      result,
      callback
    );
  }

  if (v2Action === 'landlord_onboarding_complete') {
    const result =
      completeLandlordOnboardingByLineUid_(
        lineUserId
      );

    if (bridge === '1') {
      return htmlBridgeOutput_(
        result,
        requestId
      );
    }

    return jsonOutput_(
      result,
      callback
    );
  }

  if (v2Action === 'landlord_team_init') {
    const result =
      getLandlordTeamInitByLineUid_(
        lineUserId
      );

    return bridge === '1'
      ? htmlBridgeOutput_(result, requestId)
      : jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_team_invite_create') {
    const result =
      createLandlordTeamInvitationByLineUid_(
        lineUserId,
        e.parameter.invite_name || '',
        e.parameter.invite_role || '',
        e.parameter.invite_phone || '',
        e.parameter.invite_email || '',
        e.parameter.expires_days || '',
        e.parameter.note || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(result, requestId)
      : jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_team_invite_cancel') {
    const result =
      cancelLandlordTeamInvitationByLineUid_(
        lineUserId,
        e.parameter.invitation_id || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(result, requestId)
      : jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_team_member_update') {
    const result =
      updateLandlordTeamMemberByLineUid_(
        lineUserId,
        e.parameter.membership_id || '',
        e.parameter.role || '',
        e.parameter.member_status || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(result, requestId)
      : jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_team_member_remove') {
    const result =
      removeLandlordTeamMemberByLineUid_(
        lineUserId,
        e.parameter.membership_id || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(result, requestId)
      : jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_invitation_init') {
    const result =
      getLandlordInvitationInit_(
        e.parameter.invite_token ||
        e.parameter.token ||
        '',
        lineUserId
      );

    return bridge === '1'
      ? htmlBridgeOutput_(result, requestId)
      : jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_invitation_accept') {
    const result =
      acceptLandlordInvitationByLineUid_(
        lineUserId,
        e.parameter.invite_token ||
        e.parameter.token ||
        '',
        e.parameter.display_name || '',
        e.parameter.phone || '',
        e.parameter.email || '',
        e.parameter.profile_display_name || '',
        e.parameter.profile_picture_url || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(result, requestId)
      : jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_workspace_activity_init') {
    const result =
      getLandlordWorkspaceActivityByLineUid_(
        lineUserId,
        e.parameter.limit || '',
        e.parameter.action_filter || ''
      );

    if (bridge === '1') {
      return htmlBridgeOutput_(
        result,
        requestId
      );
    }

    return jsonOutput_(
      result,
      callback
    );
  }

  if (v2Action === 'landlord_notifications_init') {
    const result =
      getLandlordNotificationsInitByLineUid_(
        lineUserId,
        e.parameter.status_filter || 'all',
        e.parameter.event_filter || 'all'
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_notification_mark_read') {
    const result =
      markLandlordNotificationReadByLineUid_(
        lineUserId,
        e.parameter.notification_id || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_notifications_mark_all_read') {
    const result =
      markAllLandlordNotificationsReadByLineUid_(
        lineUserId
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_settings_init') {
    const result =
      getLandlordSettingsInitByLineUid_(
        lineUserId
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_settings_save_profile') {
    const result =
      saveLandlordSettingsProfileByLineUid_(
        lineUserId,
        e.parameter.display_name || '',
        e.parameter.legal_name || '',
        e.parameter.phone || '',
        e.parameter.email || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_settings_save_workspace') {
    const result =
      saveLandlordSettingsWorkspaceByLineUid_(
        lineUserId,
        e.parameter.workspace_name || '',
        e.parameter.timezone || 'Asia/Taipei',
        e.parameter.currency || 'TWD',
        e.parameter.note || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_settings_save_payment') {
    const result =
      saveLandlordSettingsPaymentByLineUid_(
        lineUserId,
        e.parameter.bank_code || '',
        e.parameter.bank_name || '',
        e.parameter.branch_name || '',
        e.parameter.bank_account || '',
        e.parameter.bank_account_name || '',
        e.parameter.payment_note || '',
        e.parameter.payment_account_id || '',
        e.parameter.account_name || '',
        e.parameter.activate || '',
        e.parameter.create_new || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
        callback
        );
  }

  if (
    v2Action ===
    'landlord_settings_set_default_payment'
  ) {
    const result =
      setLandlordSettingsDefaultPaymentByLineUid_(
        lineUserId,
        e.parameter.payment_account_id || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_settings_save_preferences') {
    const result =
      saveLandlordSettingsPreferencesByLineUid_(
        lineUserId,
        e.parameter.payload_json || '{}'
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_announcements_init') {
    const result =
      getLandlordAnnouncementsInitByLineUid_(
        lineUserId,
        e.parameter.history_filter || 'all'
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_announcement_send') {
    const result =
      sendLandlordAnnouncementByLineUid_(
        lineUserId,
        e.parameter.title || '',
        e.parameter.body || '',
        e.parameter.category || 'general',
        e.parameter.priority || 'normal',
        e.parameter.audience_type || 'all',
        e.parameter.property_id || '',
        e.parameter.tenant_ids_json || '[]'
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_announcement_retry') {
    const result =
      retryLandlordAnnouncementByLineUid_(
        lineUserId,
        e.parameter.announcement_id || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_tenant_checkins_init') {
    const result =
      getLandlordTenantCheckinsInitByLineUid_(
        lineUserId,
        e.parameter.property_id || '',
        e.parameter.status_filter || 'all'
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_tenant_checkin_save') {
    const result =
      saveLandlordTenantCheckinByLineUid_(
        lineUserId,
        e.parameter.contract_id || '',
        e.parameter.scheduled_checkin_date || '',
        e.parameter.checkin_status || 'pending',
        e.parameter.key_handover_status || 'pending',
        e.parameter.first_meter_reading || '',
        e.parameter.note || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_tenant_checkin_send_welcome') {
    const result =
      sendLandlordTenantCheckinWelcomeByLineUid_(
        lineUserId,
        e.parameter.contract_id || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_bill_notifications_init') {
    const result =
      getLandlordBillNotificationsInitByLineUid_(
        lineUserId,
        e.parameter.bill_month || '',
        e.parameter.property_id || '',
        e.parameter.status_filter || 'all'
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_bill_notifications_send') {
    const result =
      sendLandlordBillNotificationsByLineUid_(
        lineUserId,
        e.parameter.bill_ids_json || '[]'
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_monthly_bill_notifications_send') {
    const result =
      sendLandlordMonthlyBillNotificationsByLineUid_(
        lineUserId,
        e.parameter.bill_month || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_billing_init') {
    const result =
      getLandlordBillingInitByLineUid_(
        lineUserId,
        e.parameter.bill_month || '',
        e.parameter.property_id || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_bills_generate') {
    const result =
      generateLandlordBillsByLineUid_(
        lineUserId,
        e.parameter.bill_month || '',
        e.parameter.items_json || '[]'
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_bill_apply_initial_rent_credit') {
    const result =
      applyLandlordInitialRentCreditByLineUid_(
        lineUserId,
        e.parameter.bill_id || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_tenant_create_init') {
    const result =
      getLandlordTenantCreateInitByLineUid_(
        lineUserId,
        e.parameter.property_id || '',
        e.parameter.room_id || '',
        e.parameter.previous_contract_id || '',
        e.parameter.tenant_id || '',
        e.parameter.supersede_contract_id || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_tenant_create') {
    const result =
      createLandlordTenantLeaseByLineUid_(
        lineUserId,
        e.parameter.tenant_name || '',
        e.parameter.tenant_phone || '',
        e.parameter.tenant_email || '',
        e.parameter.property_id || '',
        e.parameter.room_id || '',
        e.parameter.start_date || '',
        e.parameter.end_date || '',
        e.parameter.rent_amount || '',
        e.parameter.management_fee || '',
        e.parameter.deposit_months || '',
        e.parameter.deposit_amount || '',
        e.parameter.payment_day || '',
        e.parameter.electricity_fee_rate || '',
        e.parameter.equipment_fee_rate || '',
        e.parameter.note || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(
          result,
          requestId
        )
      : jsonOutput_(
          result,
          callback
        );
  }

  if (v2Action === 'landlord_subscription_init') {
    return jsonOutput_({success:false,code:'POST_REQUIRED',message:'請使用已驗證登入的 POST 請求'}, callback);
  }

  if (v2Action === 'landlord_properties_init') {
    const result =
      getLandlordPropertiesInitByLineUid_(
        lineUserId,
        e.parameter.include_archived || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(result, requestId)
      : jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_room_center_init') {
    const result =
      getLandlordRoomCenterInitByLineUid_(
        lineUserId,
        e.parameter.include_archived || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(result, requestId)
      : jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_property_save') {
    const result =
      saveLandlordPropertyByLineUid_(
        lineUserId,
        e.parameter.property_id || '',
        e.parameter.property_name || '',
        e.parameter.city || '',
        e.parameter.district || '',
        e.parameter.property_address || '',
        e.parameter.property_type || '',
        e.parameter.payment_account_id || '',
        e.parameter.note || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(result, requestId)
      : jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_property_archive') {
    const result =
      archiveLandlordPropertyByLineUid_(
        lineUserId,
        e.parameter.property_id || '',
        e.parameter.archive_reason || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(result, requestId)
      : jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_room_website_save') {
    const result = workspaceResult_(false, 'AUTH_REQUIRED', '房源網址請由已驗證的登入 POST 儲存');
    return bridge === '1' ? htmlBridgeOutput_(result, requestId) : jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_room_save') {
    const result =
      saveLandlordRoomByLineUid_(
        lineUserId,
        e.parameter.room_id || '',
        e.parameter.property_id || '',
        e.parameter.room_name || '',
        e.parameter.rent_amount || '',
        e.parameter.management_fee || '',
        e.parameter.electricity_fee_rate || '',
        e.parameter.equipment_fee_rate || '',
        e.parameter.equipment_fee_rate_summer || '',
        e.parameter.equipment_fee_rate_regular || '',
        e.parameter.payment_day || '',
        e.parameter.deposit_months || '',
        e.parameter.deposit_amount || '',
        e.parameter.room_status || '',
        e.parameter.note || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(result, requestId)
      : jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_room_account_toggle') {
    const result =
      setLandlordRoomAccountToggleByLineUid_(
        lineUserId,
        e.parameter.room_id || '',
        e.parameter.enabled || e.parameter.account_status || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(result, requestId)
      : jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_room_archive') {
    const result =
      archiveLandlordRoomByLineUid_(
        lineUserId,
        e.parameter.room_id || '',
        e.parameter.archive_reason || ''
      );

    return bridge === '1'
      ? htmlBridgeOutput_(result, requestId)
      : jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_workspace_create') {
    const result =
      createAdditionalLandlordWorkspaceByLineUid_(
        lineUserId,
        e.parameter.workspace_name || '',
        e.parameter.workspace_type || '',
        e.parameter.note || ''
      );

    if (bridge === '1') {
      return htmlBridgeOutput_(
        result,
        requestId
      );
    }

    return jsonOutput_(
      result,
      callback
    );
  }

  if (v2Action === 'landlord_workspace_context') {
    const result =
      getLandlordWorkspaceContextByLineUid_(
        lineUserId
      );

    if (bridge === '1') {
      return htmlBridgeOutput_(
        result,
        requestId
      );
    }

    return jsonOutput_(
      result,
      callback
    );
  }

  if (v2Action === 'landlord_workspace_switch') {
    const workspaceId =
      e.parameter.workspace_id || '';

    const result =
      setLandlordActiveWorkspaceByLineUid_(
        lineUserId,
        workspaceId
      );

    if (bridge === '1') {
      return htmlBridgeOutput_(
        result,
        requestId
      );
    }

    return jsonOutput_(
      result,
      callback
    );
  }

  if (v2Action === 'tenant_home') {
    const result = getTenantHomeByLineUid(lineUserId);

    if (bridge === '1') {
      return htmlBridgeOutput_(result, requestId);
    }

    return jsonOutput_(result, callback);
  }

if (v2Action === 'tenant_payment_report_init') {
  const result = getTenantPaymentReportInitByLineUid(lineUserId);

  if (bridge === '1') {
    return htmlBridgeOutput_(result, requestId);
  }

  return jsonOutput_(result, callback);
}

if (v2Action === 'tenant_payment_report_submit') {
  const billId = e.parameter.bill_id || '';
  const reportedLast5 = e.parameter.reported_last5 || '';
  const reportedPaidDate = e.parameter.reported_paid_date || '';
  const note = e.parameter.note || '';

  const result = submitTenantPaymentReportByLineUid_(
    lineUserId,
    billId,
    reportedLast5,
    reportedPaidDate,
    note
  );

  if (bridge === '1') {
    return htmlBridgeOutput_(result, requestId);
  }

  return jsonOutput_(result, callback);
}

if (v2Action === 'tenant_message_init') {
  const result = getTenantMessageInitByLineUid(lineUserId);

  if (bridge === '1') {
    return htmlBridgeOutput_(result, requestId);
  }

  return jsonOutput_(result, callback);
}

if (v2Action === 'tenant_message_submit') {
  const messageCategory = e.parameter.message_category || '';
  const messageTitle = e.parameter.message_title || '';
  const messageBody = e.parameter.message_body || '';
  const priority = e.parameter.priority || 'normal';
  const contactTime = e.parameter.contact_time || '';

  const result = submitTenantMessageByLineUid_(
    lineUserId,
    messageCategory,
    messageTitle,
    messageBody,
    priority,
    contactTime
  );

  if (bridge === '1') {
    return htmlBridgeOutput_(result, requestId);
  }

  return jsonOutput_(result, callback);
}


  if (v2Action === 'tenant_bills') {
    const result = getTenantBillsByLineUid(lineUserId);

    if (bridge === '1') {
      return htmlBridgeOutput_(result, requestId);
    }

    return jsonOutput_(result, callback);
  }

  if (v2Action === 'tenant_payment_account_cover') {
    const result =
      getTenantPaymentAccountCoverByLineUid_(
        lineUserId
      );

    if (bridge === '1') {
      return htmlBridgeOutput_(result, requestId);
    }

    return jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_home') {
    const result = getWorkspaceLandlordHomeNativeByLineUid_(lineUserId);

    if (bridge === '1') {
      return htmlBridgeOutput_(result, requestId);
    }

    return jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_home_bootstrap') {
    const result = getWorkspaceLandlordHomeBootstrapByLineUid_(
      lineUserId,
      e.parameter.section || '',
      e.parameter.read_view || ''
    );

    if (bridge === '1') {
      return htmlBridgeOutput_(result, requestId);
    }

    return jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_arrears') {
    const result = getWorkspaceLandlordArrearsNativeByLineUid_(lineUserId);

    if (bridge === '1') {
      return htmlBridgeOutput_(result, requestId);
    }

    return jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_payment_calendar') {
    const result = getWorkspaceLandlordPaymentCalendarNativeByLineUid_(lineUserId);

    if (bridge === '1') {
      return htmlBridgeOutput_(result, requestId);
    }

    return jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_bill_test_archive_candidates') {
    const result =
      getWorkspaceLandlordTestBillArchiveCandidatesByLineUid_(
        lineUserId
      );

    if (bridge === '1') {
      return htmlBridgeOutput_(result, requestId);
    }

    return jsonOutput_(result, callback);
  }

  if (v2Action === 'landlord_tenants') {
  const result = getWorkspaceLandlordTenantsNativeByLineUid_(lineUserId, e.parameter.read_view || '');

  if (bridge === '1') {
    return htmlBridgeOutput_(result, requestId);
  }

  return jsonOutput_(result, callback);
}

if (v2Action === 'landlord_line_logs') {
  const tenantId = e.parameter.tenant_id || '';
  const tenantUserId = e.parameter.tenant_user_id || '';

  const result = getWorkspaceLandlordLineLogsByLineUid_(
    lineUserId,
    tenantId,
    tenantUserId
  );

  if (bridge === '1') {
    return htmlBridgeOutput_(result, requestId);
  }

  return jsonOutput_(result, callback);
}

if (v2Action === 'landlord_send_tenant_message') {
  const tenantId = String(
    e.parameter.tenant_id || ''
  ).trim();

  const tenantUserId = String(
    e.parameter.tenant_user_id || ''
  ).trim();

  const messageType = String(
    e.parameter.message_type || ''
  )
    .trim()
    .toLowerCase();

  const messageText = String(
    e.parameter.message_text || ''
  ).trim();

  const result = workspaceLandlordSendTenantMessageByLineUid_(
    lineUserId,
    tenantId,
    tenantUserId,
    messageType,
    messageText
  );

  if (bridge === '1') {
    return htmlBridgeOutput_(
      result,
      requestId
    );
  }

  return jsonOutput_(
    result,
    callback
  );
}

if (v2Action === 'landlord_messages_init') {
  const result = getWorkspaceLandlordMessagesInitByLineUid_(lineUserId);

  if (bridge === '1') {
    return htmlBridgeOutput_(result, requestId);
  }

  return jsonOutput_(result, callback);
}

if (v2Action === 'landlord_message_update') {
  const messageId = e.parameter.message_id || '';
  const status = e.parameter.status || '';
  const landlordReply = e.parameter.landlord_reply || '';

  const result = updateWorkspaceLandlordTenantMessageByLineUid_(
    lineUserId,
    messageId,
    status,
    landlordReply
  );

  if (bridge === '1') {
    return htmlBridgeOutput_(result, requestId);
  }

  return jsonOutput_(result, callback);
}

if (v2Action === 'landlord_payment_reports_init') {
  const result = getWorkspaceLandlordPaymentReportsInitByLineUid_(
    lineUserId
  );

  if (bridge === '1') {
    return htmlBridgeOutput_(
      result,
      requestId
    );
  }

  return jsonOutput_(
    result,
    callback
  );
}

if (v2Action === 'landlord_revenue_dashboard_init') {
  const result = getLandlordRevenueDashboardByLineUid_(
    lineUserId,
    {
      range: e.parameter.range || '',
      from_month: e.parameter.from_month || '',
      to_month: e.parameter.to_month || '',
      property_id: e.parameter.property_id || ''
    }
  );

  if (bridge === '1') {
    return htmlBridgeOutput_(
      result,
      requestId
    );
  }

  return jsonOutput_(
    result,
    callback
  );
}

if (v2Action === 'landlord_payment_report_update') {
  const reportId =
    e.parameter.report_id || '';

  const decision =
    e.parameter.decision || '';

  const rejectReason =
    e.parameter.reject_reason || '';

  const landlordNote =
    e.parameter.landlord_note || '';

  const result =
    updateWorkspaceLandlordPaymentReportByLineUid_(
      lineUserId,
      reportId,
      decision,
      rejectReason,
      landlordNote
    );

  if (bridge === '1') {
    return htmlBridgeOutput_(
      result,
      requestId
    );
  }

  return jsonOutput_(
    result,
    callback
  );
}

if (v2Action === 'landlord_payment_report_settle') {
  const reportId =
    String(
      e.parameter.report_id || ''
    ).trim();

  const landlordNote =
    String(
      e.parameter.landlord_note || ''
    ).trim();

  if (!reportId) {
    const result = {
      success: false,
      code: 'MISSING_REPORT_ID',
      message: '缺少付款回報 ID'
    };

    if (bridge === '1') {
      return htmlBridgeOutput_(
        result,
        requestId
      );
    }

    return jsonOutput_(
      result,
      callback
    );
  }

  const result =
    settleWorkspaceLandlordPaymentReportByLineUid_(
      lineUserId,
      reportId,
      landlordNote
    );

  if (bridge === '1') {
    return htmlBridgeOutput_(
      result,
      requestId
    );
  }

  return jsonOutput_(
    result,
    callback
  );
}

if (v2Action === 'landlord_bill_manual_settlement_status') {
  const result = getManualSettlementStatusByLineUid_(lineUserId, e.parameter.bill_id || '');
  return bridge === '1' ? htmlBridgeOutput_(result, requestId) : jsonOutput_(result, callback);
}

if (v2Action === 'landlord_bill_manual_settle') {
  const billId = String(
    e.parameter.bill_id || ''
  ).trim();

  const paymentDate = String(
    e.parameter.payment_date || ''
  ).trim();

  const paymentMethod = String(
    e.parameter.payment_method || ''
  )
    .trim()
    .toLowerCase();

  const paymentAmount = String(
    e.parameter.payment_amount || ''
  ).trim();

  const bankLast5 = String(
    e.parameter.bank_last5 || ''
  ).trim();

  const confirmationSource = String(
    e.parameter.confirmation_source || ''
  )
    .trim()
    .toLowerCase();

  const landlordNote = String(
    e.parameter.landlord_note || ''
  ).trim();

  const notifyTenant = String(
    e.parameter.notify_tenant || 'true'
  )
    .trim()
    .toLowerCase();

  const result =
    manualSettleWorkspaceLandlordBillByLineUid_(
      lineUserId,
      billId,
      paymentDate,
      paymentMethod,
      paymentAmount,
      bankLast5,
      confirmationSource,
      landlordNote,
      notifyTenant
    );

  if (bridge === '1') {
    return htmlBridgeOutput_(
      result,
      requestId
    );
  }

  return jsonOutput_(
    result,
    callback
  );
}

if (v2Action === 'landlord_bill_reopen') {
  const billId = String(
    e.parameter.bill_id || ''
  ).trim();

  const reversalReason = String(
    e.parameter.reversal_reason || ''
  ).trim();

  const notifyTenant = String(
    e.parameter.notify_tenant || 'true'
  )
    .trim()
    .toLowerCase();

  const result =
    reopenWorkspaceLandlordBillByLineUid_(
      lineUserId,
      billId,
      reversalReason,
      notifyTenant
    );

  if (bridge === '1') {
    return htmlBridgeOutput_(
      result,
      requestId
    );
  }

  return jsonOutput_(
    result,
    callback
  );
}

if (v2Action === 'landlord_bill_test_archive') {
  const billId = String(
    e.parameter.bill_id || ''
  ).trim();

  const archiveReason = String(
    e.parameter.archive_reason || ''
  ).trim();

  const result =
    archiveTestWorkspaceLandlordBillByLineUid_(
      lineUserId,
      billId,
      archiveReason
    );

  if (bridge === '1') {
    return htmlBridgeOutput_(
      result,
      requestId
    );
  }

  return jsonOutput_(
    result,
    callback
  );
}

if (v2Action === 'landlord_bill_void') {
  const result =
    voidWorkspaceLandlordBillByLineUid_(
      lineUserId,
      String(e.parameter.bill_id || '').trim(),
      String(e.parameter.void_reason || '').trim()
    );

  return bridge === '1'
    ? htmlBridgeOutput_(result, requestId)
    : jsonOutput_(result, callback);
}

if (
  v2Action ===
  'landlord_paid_bills_init'
) {
  const result =
    getWorkspaceLandlordPaidBillsInitByLineUid_(
      lineUserId
    );

  if (bridge === '1') {
    return htmlBridgeOutput_(
      result,
      requestId
    );
  }

  return jsonOutput_(
    result,
    callback
  );
}

// ==================================================
// V2 Contract Request Routes
// 房客合約、續約、退租與房東審核
// ==================================================


// --------------------------------------------------
// 房客：讀取目前合約與申請紀錄
//
// v2_action=tenant_contract_init
// --------------------------------------------------

if (
  v2Action ===
  'tenant_contract_init'
) {
  const result =
    getTenantContractInitByLineUid_(
      lineUserId
    );

  if (bridge === '1') {
    return htmlBridgeOutput_(
      result,
      requestId
    );
  }

  return jsonOutput_(
    result,
    callback
  );
}


// --------------------------------------------------
// 房客：送出續約／解約申請
//
// v2_action=tenant_contract_request_submit
//
// request_type:
// - renewal
// - termination
//
// termination_type:
// - early_termination
// - non_renewal
// --------------------------------------------------

if (
  v2Action ===
  'tenant_contract_request_submit'
) {
  const requestData = {
    request_type:
      String(
        e.parameter.request_type ||
        ''
      )
        .trim()
        .toLowerCase(),

    requested_date:
      String(
        e.parameter.requested_date ||
        ''
      ).trim(),

    /*
     * 續約條件
     */
    requested_start_date:
      String(
        e.parameter.requested_start_date ||
        ''
      ).trim(),

    requested_term_months:
      String(
        e.parameter.requested_term_months ||
        ''
      ).trim(),

    requested_rent_amount:
      String(
        e.parameter.requested_rent_amount ||
        ''
      ).trim(),

    requested_management_fee:
      String(
        e.parameter.requested_management_fee ||
        ''
      ).trim(),

    preferred_end_date:
      String(
        e.parameter.preferred_end_date ||
        ''
      ).trim(),

    /*
     * 解約／退租條件
     */
    termination_type:
      String(
        e.parameter.termination_type ||
        ''
      )
        .trim()
        .toLowerCase(),

    move_out_date:
      String(
        e.parameter.move_out_date ||
        ''
      ).trim(),

    reason:
      String(
        e.parameter.reason ||
        ''
      ).trim(),

    note:
      String(
        e.parameter.note ||
        ''
      ).trim()
  };

  const result =
    submitTenantContractRequestByLineUid_(
      lineUserId,
      requestData
    );

  if (bridge === '1') {
    return htmlBridgeOutput_(
      result,
      requestId
    );
  }

  return jsonOutput_(
    result,
    callback
  );
}


// --------------------------------------------------
// 房客：查詢自己的申請紀錄
//
// v2_action=tenant_contract_requests
// --------------------------------------------------

if (
  v2Action ===
  'tenant_contract_requests'
) {
  const result =
    getTenantContractRequestsByLineUid_(
      lineUserId
    );

  if (bridge === '1') {
    return htmlBridgeOutput_(
      result,
      requestId
    );
  }

  return jsonOutput_(
    result,
    callback
  );
}


// --------------------------------------------------
// 房客：取消待處理申請
//
// v2_action=tenant_contract_request_cancel
// --------------------------------------------------

if (
  v2Action ===
  'tenant_contract_request_cancel'
) {
  const contractRequestId =
    String(
      e.parameter.request_id ||
      ''
    ).trim();

  const cancelReason =
    String(
      e.parameter.cancel_reason ||
      ''
    ).trim();

  const result =
    cancelTenantContractRequestByLineUid_(
      lineUserId,
      contractRequestId,
      cancelReason
    );

  if (bridge === '1') {
    return htmlBridgeOutput_(
      result,
      requestId
    );
  }

  return jsonOutput_(
    result,
    callback
  );
}


// --------------------------------------------------
// 房東：合約申請管理初始化
//
// v2_action=landlord_contract_requests_init
// --------------------------------------------------

if (
  v2Action ===
  'landlord_contract_requests_init'
) {
  const result =
    getWorkspaceLandlordContractRequestsInitByLineUid_(
      lineUserId
    );

  if (bridge === '1') {
    return htmlBridgeOutput_(
      result,
      requestId
    );
  }

  return jsonOutput_(
    result,
    callback
  );
}


// --------------------------------------------------
// 房東：原生合約簽署審核清單
//
// v2_action=landlord_contract_signing_reviews_init
// --------------------------------------------------

if (
  v2Action ===
  'landlord_contract_signing_reviews_init'
) {
  const result = tenantContractSigningReviewError_(
    'LANDLORD_REVIEW_POST_EXCHANGE_REQUIRED'
  );

  if (bridge === '1') {
    return htmlBridgeOutput_(
      result,
      requestId
    );
  }

  return jsonOutput_(
    result,
    callback
  );
}


// --------------------------------------------------
// 房東：核准或駁回原生合約簽署
//
// v2_action=landlord_contract_signing_review_update
// --------------------------------------------------

if (
  v2Action ===
  'landlord_contract_signing_review_update'
) {
  const result = tenantContractSigningReviewError_(
    'LANDLORD_REVIEW_POST_EXCHANGE_REQUIRED'
  );

  if (bridge === '1') {
    return htmlBridgeOutput_(
      result,
      requestId
    );
  }

  return jsonOutput_(
    result,
    callback
  );
}


// --------------------------------------------------
// 房東：合約文件管理初始化
//
// v2_action=landlord_contract_documents_init
//
// 可加篩選 contract_id / tenant_id 查詢歷史文件
// --------------------------------------------------

if (
  v2Action ===
  'landlord_contract_documents_init'
) {
  const contractId =
    String(
      e.parameter.contract_id ||
      ''
    ).trim();

  const tenantId =
    String(
      e.parameter.tenant_id ||
      ''
    ).trim();

  const result =
    getLandlordContractDocumentsInitByLineUid_(
      lineUserId,
      contractId,
      tenantId
    );

  if (bridge === '1') {
    return htmlBridgeOutput_(result, requestId);
  }

  return jsonOutput_(
    result,
    callback
  );
}


// --------------------------------------------------
// 房東：合約文件下載
//
// v2_action=landlord_contract_document_download
// --------------------------------------------------

if (
  v2Action ===
  'landlord_contract_document_download'
) {
  const documentId =
    String(
      e.parameter.document_id ||
      e.parameter.documentId ||
      ''
    ).trim();

  const result =
    getLandlordContractDocumentDownloadByLineUid_(
      lineUserId,
      documentId
    );

  if (bridge === '1') {
    return htmlBridgeOutput_(result, requestId);
  }

  return jsonOutput_(
    result,
    callback
  );
}


// --------------------------------------------------
// 房東：核准、駁回、完成合約申請
//
// v2_action=landlord_contract_request_update
//
// status:
// - approved
// - rejected
// - completed
//
// 續約核准參數：
// - approved_start_date
// - approved_term_months
// - approved_rent_amount
// - approved_management_fee
// - approved_end_date
//
// 解約核准參數：
// - approved_move_out_date
// - penalty_status
// - penalty_amount
// - penalty_note
// --------------------------------------------------

if (
  v2Action ===
  'landlord_contract_request_update'
) {
  const contractRequestId =
    String(
      e.parameter.request_id ||
      ''
    ).trim();

  /*
   * 同時支援 status、decision、action。
   */
  const newStatus =
    String(
      e.parameter.status ||
      e.parameter.decision ||
      e.parameter.action ||
      ''
    )
      .trim()
      .toLowerCase();

  const landlordNote =
    String(
      e.parameter.landlord_note ||
      e.parameter.reject_reason ||
      ''
    ).trim();

  /*
   * 房東核准條件。
   *
   * 空白值會交由後端使用房客申請值
   * 或目前合約值作為預設。
   */
  const decisionData = {
    /*
     * 續約核准條件
     */
    approved_start_date:
      String(
        e.parameter.approved_start_date ||
        ''
      ).trim(),

    approved_term_months:
      String(
        e.parameter.approved_term_months ||
        ''
      ).trim(),

    approved_rent_amount:
      String(
        e.parameter.approved_rent_amount ||
        ''
      ).trim(),

    approved_management_fee:
      String(
        e.parameter.approved_management_fee ||
        ''
      ).trim(),

    approved_end_date:
      String(
        e.parameter.approved_end_date ||
        ''
      ).trim(),

    /*
     * 解約核准條件
     */
    approved_move_out_date:
      String(
        e.parameter.approved_move_out_date ||
        ''
      ).trim(),

    penalty_status:
      String(
        e.parameter.penalty_status ||
        ''
      )
        .trim()
        .toLowerCase(),

    penalty_amount:
      String(
        e.parameter.penalty_amount ||
        ''
      ).trim(),

    penalty_note:
      String(
        e.parameter.penalty_note ||
        ''
      ).trim()
  };

  const result =
    updateWorkspaceLandlordContractRequestByLineUid_(
      lineUserId,
      contractRequestId,
      newStatus,
      landlordNote,
      decisionData
    );

  if (bridge === '1') {
    return htmlBridgeOutput_(
      result,
      requestId
    );
  }

  return jsonOutput_(
    result,
    callback
  );
}


  if (v2Action) {
    const result = {
      success: false,
      code: 'UNKNOWN_V2_ACTION',
      message: '不支援的 V2 API 路由：' + v2Action
    };

    if (bridge === '1') {
      return htmlBridgeOutput_(
        result,
        requestId
      );
    }

    return jsonOutput_(
      result,
      callback
    );
  }



  // ==================================================
  // ECPay 綠界付款頁
  // 沒有 v2_action 時才會走這裡
  // ==================================================

  const ecpayConfig =
    getEcpayConfig_();

  let rawAmount = e.parameter.amount || '50';
  let amount = Math.round(Number(rawAmount));

  if (!amount || amount <= 0) {
    amount = 50;
  }

  let desc = e.parameter.desc || 'CMWebs管理費';

  const now = new Date();

  const tradeDate = Utilities.formatDate(
    now,
    'Asia/Taipei',
    'yyyy/MM/dd HH:mm:ss'
  );

  const tradeNo =
    'CM' +
    Utilities.formatDate(now, 'Asia/Taipei', 'yyyyMMddHHmmss') +
    Math.floor(Math.random() * 999);

  const params = {
    MerchantID:
      ecpayConfig.merchantId,
    MerchantTradeNo: tradeNo,
    MerchantTradeDate: tradeDate,
    PaymentType: 'aio',
    TotalAmount: amount.toString(),
    TradeDesc: 'CMWebs系統服務費',
    ItemName: 'CMWebs 智能租管服務費 (' + desc + ')',
    ReturnURL: 'https://hook.us2.make.com/f5af9sfxvhuvwub3ntwqe5iexhjrmjaa',
    ClientBackURL: 'https://line.me/R/ti/p/@114djwkv',
    CustomField1: desc,
    ChoosePayment: 'ALL',
    EncryptType: '1'
  };

  params.CheckMacValue =
    generateCheckMacValue(
      params,
      ecpayConfig.hashKey,
      ecpayConfig.hashIv
    );

  let formHtml = `
    <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>CMWebs 結帳確認</title>

        <style>
          body {
            font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif;
            background-color: #f4f7f6;
            display: flex;
            justify-content: center;
            align-items: center;
            height: 100vh;
            margin: 0;
          }

          .card {
            background: #ffffff;
            padding: 40px 30px;
            border-radius: 12px;
            box-shadow: 0 10px 25px rgba(0, 0, 0, 0.05);
            text-align: center;
            max-width: 350px;
            width: 90%;
          }

          .title {
            color: #333333;
            font-size: 20px;
            margin-bottom: 10px;
            font-weight: bold;
          }

          .amount {
            color: #00c300;
            font-size: 32px;
            font-weight: bold;
            margin: 20px 0;
          }

          .btn {
            background-color: #00c300;
            color: #ffffff;
            border: none;
            padding: 15px 30px;
            font-size: 18px;
            border-radius: 8px;
            cursor: pointer;
            width: 100%;
            transition: background 0.3s;
            box-shadow: 0 4px 6px rgba(0, 195, 0, 0.3);
            font-weight: bold;
          }

          .btn:active {
            background-color: #009900;
            transform: translateY(2px);
          }

          .note {
            color: #888888;
            font-size: 13px;
            margin-top: 20px;
            line-height: 1.5;
          }
        </style>
      </head>

      <body>
        <div class="card">
          <div class="title">🏠 CMWebs 系統服務費</div>
          <div class="amount">NT$ ${amount}</div>

          <form id="ecpay-form" action="https://payment.ecpay.com.tw/Cashier/AioCheckOut/V5" method="POST" target="_top">
  `;

  for (let key in params) {
    formHtml += `
            <input type="hidden" name="${escapeHtmlForInput_(key)}" value="${escapeHtmlForInput_(params[key])}">
    `;
  }

  formHtml += `
            <button type="submit" class="btn">前往綠界安全結帳</button>
          </form>

          <div class="note">
            點擊按鈕將跳轉至 ECPay 綠界科技進行安全付款
          </div>
        </div>
      </body>
    </html>
  `;

  return HtmlService.createHtmlOutput(formHtml);
}


// ==================================================
// 綠界 CheckMacValue SHA256
// ==================================================

function generateCheckMacValue(params, hashKey, hashIv) {
  const keys = Object.keys(params).sort();

  let str = 'HashKey=' + hashKey;

  for (let i = 0; i < keys.length; i++) {
    str += '&' + keys[i] + '=' + params[keys[i]];
  }

  str += '&HashIV=' + hashIv;

  str = encodeURIComponent(str).replace(/%20/g, '+');

  str = str
    .replace(/%2d/ig, '-')
    .replace(/%5f/ig, '_')
    .replace(/%2e/ig, '.')
    .replace(/%21/ig, '!')
    .replace(/%2a/ig, '*')
    .replace(/%28/ig, '(')
    .replace(/%29/ig, ')');

  str = str.toLowerCase();

  const rawHash = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    str,
    Utilities.Charset.UTF_8
  );

  let txtHash = '';

  for (let i = 0; i < rawHash.length; i++) {
    let hashVal = rawHash[i];

    if (hashVal < 0) {
      hashVal += 256;
    }

    if (hashVal.toString(16).length === 1) {
      txtHash += '0';
    }

    txtHash += hashVal.toString(16);
  }

  return txtHash.toUpperCase();
}


// ==================================================
// HTML Input Escape
// ==================================================

function escapeHtmlForInput_(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * LINE Webhook 接收入口
 * LINE Developers Webhook URL 會用 POST 打到這裡
 */
function doPost(e) {
  const output = dispatchV2Post_(e);
  let action = '';
  try {
    const body = e && e.postData && e.postData.contents || '';
    let request;
    try { request = JSON.parse(body); }
    catch (_) { request = repairRouteDecodeFormBody_(body); }
    action = String(request && (request.action || request.v2_action) || 'LINE_WEBHOOK');
  } catch (_) {}
  return typeof readReplicaAfterResponse_ === 'function'
    ? readReplicaAfterResponse_(action, output)
    : output;
}

function dispatchV2Post_(e) {
  runtimeSnapshotBegin_('POST');
  try {
    e = e || {};

    const bankRequest = bankReceiptPostRequest_(e);
    if (bankRequest.handled) {
      let bankResult;
      try { bankResult = bankReceiptDispatch_(bankRequest.action, bankRequest.request); }
      catch (_) { bankResult = bankReceiptError_('BANK_RECEIPT_FAILED', '入帳通知處理未完成，請重新整理核對結果'); }
      if (bankRequest.request.response_mode === 'bridge') {
        return htmlBridgeOutput_(bankResult, bankRequest.request.request_id || '');
      }
      return ContentService.createTextOutput(JSON.stringify(bankResult)).setMimeType(ContentService.MimeType.JSON);
    }

    const repairPostRequest = repairRouteRequestFromPostBody_(e);
    if (repairPostRequest.handled) {
      const repairRequest = repairPostRequest.request || {};
      const result = repairPostRequest.success
        ? dispatchRepairPostRoute_(repairPostRequest.action, repairRequest)
        : repairRouteAuthError_(
          repairPostRequest.code,
          repairPostRequest.message
        );
      runtimeSnapshotBegin_(repairPostRequest.action || 'repair_auth_rejected');
      if (String(repairRequest.response_mode || '').trim() === 'bridge') {
        return htmlBridgeOutput_(result, repairRequest.request_id || '');
      }
      return ContentService
        .createTextOutput(JSON.stringify(result))
        .setMimeType(ContentService.MimeType.JSON);
    }

    const postBody =
      e.postData && e.postData.contents
        ? e.postData.contents
        : '';

    if (postBody) {
      let request = null;

      try {
        request = JSON.parse(postBody);
      } catch (_) {}

      if (!request && postBody) {
        // Apps Script merges query and form fields into e.parameter. Read the
        // raw POST body so query credentials can never authorize a bridge.
        const formRequest = repairRouteDecodeFormBody_(postBody);
        if (String(formRequest.response_mode || '').trim() === 'bridge') {
          request = formRequest;
        }
      }

      if (request) {
        const action =
          String(request.action || request.v2_action || '')
            .trim();
        runtimeSnapshotBegin_(action);
        const useBridge =
          String(request.response_mode || '')
            .trim() === 'bridge';
        let result = null;

        if (action === 'line_worker_webhook') {
          const webhookResult=lineWorkerWebhookHandle_(request);
          runtimeSnapshotFinish_();
          return ContentService.createTextOutput(JSON.stringify(webhookResult)).setMimeType(ContentService.MimeType.JSON);
        }

        if (typeof lineSetupIsAction_ === 'function' && lineSetupIsAction_(action)) {
          const setupResult=lineSetupHandle_(action,request);
          runtimeSnapshotFinish_();
          return useBridge
            ? htmlBridgeOutput_(setupResult,request.request_id||'')
            : ContentService.createTextOutput(JSON.stringify(setupResult)).setMimeType(ContentService.MimeType.JSON);
        }

        if (action === 'read_replica_authorize') {
          const confirmation=readAuthorizationConfirm_(request);
          runtimeSnapshotFinish_();
          return ContentService.createTextOutput(JSON.stringify(confirmation)).setMimeType(ContentService.MimeType.JSON);
        }

        if (['commercial_billing_init','commercial_billing','commercial_billing_retry_provisioning','commercial_billing_workspace_mode','commercial_billing_link_line'].indexOf(action) >= 0) {
          result = platformCoreDispatchBilling_(action, request);
          return useBridge ? htmlBridgeOutput_(result, request.request_id || '') : ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
        }

        if (['landlord_register_submit','commercial_registration_email_request','commercial_registration_email_verify','commercial_registration_line'].indexOf(action) >= 0) {
          let registrationInput = null;
          try { registrationInput = typeof request.registration_json === 'string' ? JSON.parse(request.registration_json) : request.registration_input; } catch (_) {}
          if (action === 'commercial_registration_email_request') {
            result = requestCommercialEmailRegistration_(request.email || '', {request_id:request.request_id || ''});
          } else if (action === 'commercial_registration_email_verify') {
            result = verifyCommercialEmailRegistration_(request.challenge_id || '', request.code || '', registrationInput, {request_id:request.request_id || ''});
          } else {
            result = registerCommercialLandlordByVerifiedLine_(request.id_token || '', registrationInput || request, {request_id:request.request_id || ''});
          }
          return useBridge ? htmlBridgeOutput_(result, request.request_id || '') : ContentService.createTextOutput(JSON.stringify(result)).setMimeType(ContentService.MimeType.JSON);
        }

        if (
          useBridge &&
          (
            action === 'landlord_tenant_create_init' ||
            action === 'landlord_contract_initiated_init' ||
            action === 'landlord_contract_initiate_new' ||
            action === 'landlord_contract_initiate_renewal' ||
            action === 'landlord_contract_initiate_renewal_direct' ||
            action === 'landlord_contract_paper_backfill' ||
            action === 'landlord_tenant_initial_meter_init' ||
            action === 'landlord_tenant_initial_meter_save' ||
            action === 'landlord_contract_paper_signing_document' ||
            action === 'landlord_contract_paper_signing_upload'
          )
        ) {
          const policy = action === 'landlord_tenant_create_init' ||
            action === 'landlord_contract_initiated_init' ||
            action === 'landlord_tenant_initial_meter_init'
            ? 'read'
            : 'contract_write';
          result = resolveLandlordQuickLeaseBridgeAccess_(request, policy);
          const access = result && result.success === true
            ? result
            : null;

          if (access && action === 'landlord_tenant_create_init') {
            result = getLandlordTenantCreateInitByLineUid_(
              access.principal_line_user_id,
              request.property_id || '',
              request.room_id || '',
              request.previous_contract_id || '',
              request.tenant_id || '',
              request.supersede_contract_id || ''
            );
          } else if (access && action === 'landlord_contract_initiated_init') {
            result = landlordInitiatedContractListByAccess_(access);
          } else if (access && action === 'landlord_contract_initiate_new') {
            result = landlordInitiatedContractCreateNew_(
              access,
              request.input && typeof request.input === 'object' ? request.input : request
            );
          } else if (access && action === 'landlord_contract_initiate_renewal') {
            result = landlordInitiatedContractCreateRenewal_(
              access,
              request.input && typeof request.input === 'object' ? request.input : request
            );
          } else if (access && action === 'landlord_contract_initiate_renewal_direct') {
            result = landlordInitiatedContractCreateDirectRenewal_(
              access,
              request.input && typeof request.input === 'object' ? request.input : request
            );
          } else if (access && action === 'landlord_contract_paper_backfill') {
            let paperInput = null;
            try {
              paperInput = JSON.parse(String(request.input_json || ''));
            } catch (_) {}
            result = paperInput && typeof paperInput === 'object' && !Array.isArray(paperInput)
              ? landlordPaperContractBackfillByAccess_(access, paperInput)
              : landlordInitiatedContractError_('INVALID_PAPER_PAYLOAD', '紙本合約補登資料格式無效');
          } else if (access && (action === 'landlord_tenant_initial_meter_init' || action === 'landlord_tenant_initial_meter_save')) {
            let meterInput = request;
            if (request.input_json) {
              try { meterInput = JSON.parse(String(request.input_json)); }
              catch (_) { meterInput = null; }
            }
            result = meterInput && typeof meterInput === 'object' && !Array.isArray(meterInput)
              ? landlordInitialMeterByAccess_(access, meterInput, action === 'landlord_tenant_initial_meter_save')
              : landlordInitiatedContractError_('INVALID_METER_PAYLOAD', '初始電表資料格式無效');
          } else if (access && (action === 'landlord_contract_paper_signing_document' || action === 'landlord_contract_paper_signing_upload')) {
            let paperSigningInput = null;
            try { paperSigningInput = JSON.parse(String(request.input_json || '')); }
            catch (_) {}
            result = paperSigningInput && typeof paperSigningInput === 'object' && !Array.isArray(paperSigningInput)
              ? contractPaperSigningByAccess_(access, action, paperSigningInput)
              : landlordInitiatedContractError_('INVALID_PAPER_SIGNING_PAYLOAD', '紙本簽署資料格式無效');
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (
          useBridge &&
          [
            'landlord_contract_documents_init',
            'landlord_contract_document_download',
            'landlord_contract_document_upload'
          ].indexOf(action) >= 0
        ) {
          const policy = action === 'landlord_contract_document_upload'
            ? 'contract_write'
            : 'read';
          const access = resolveLandlordQuickLeaseBridgeAccess_(request, policy);
          result = access;
          if (access && access.success === true) {
            const landlordLineUserId = access.principal_line_user_id;
            if (action === 'landlord_contract_documents_init') {
              result = getLandlordContractDocumentsInitByLineUid_(
                landlordLineUserId,
                request.contract_id || '',
                request.tenant_id || '',
                access.workspace.workspace_id
              );
            } else if (action === 'landlord_contract_document_download') {
              result = getLandlordContractDocumentDownloadByLineUid_(
                landlordLineUserId,
                request.document_id || '',
                access.workspace.workspace_id
              );
            } else {
              result = uploadLandlordContractDocumentByLineUid_(
                landlordLineUserId,
                request.contract_id || '',
                request.tenant_id || '',
                request.document_type || '',
                request.file_name || '',
                request.mime_type || '',
                request.base64 || '',
                request.idempotency_key || '',
                request.note || '',
                access.workspace.workspace_id
              );
            }
          }
          return htmlBridgeOutput_(result, request.request_id || '');
        }

        if (
          action === 'tenant_repair_tickets_init' ||
          action === 'landlord_repair_tickets_init' ||
          action === 'landlord_repair_ticket_update' ||
          (typeof repairDispatchIsAction_ === 'function' && repairDispatchIsAction_(action))
        ) {
          result = dispatchRepairPostRoute_(action, request);
          if (useBridge) {
            return htmlBridgeOutput_(result, request.request_id || '');
          }
          return ContentService
            .createTextOutput(JSON.stringify(result))
            .setMimeType(ContentService.MimeType.JSON);
        }

        if (action === 'landlord_email_verify_request') {
          result =
            landlordEmailAuthPostRequires_(
              request,
              [
                'email',
                'request_id'
              ]
            ) ||
            resolveLandlordPrincipal_(
              request
            );
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              requestLandlordEmailVerificationByLineUid_(
                principal.data.principal_line_user_id || '',
                request.email || '',
                request.request_id || ''
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (action === 'landlord_email_verify_code') {
          result =
            landlordEmailAuthPostRequires_(
              request,
              [
                'challenge_id',
                'code',
                'request_id'
              ]
            ) ||
            resolveLandlordPrincipal_(
              request
            );
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              verifyLandlordEmailVerificationCodeByLineUid_(
                principal.data.principal_line_user_id || '',
                request.challenge_id || '',
                request.code || '',
                request.request_id || ''
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (action === 'landlord_email_login_request') {
          result =
            landlordEmailAuthPostRequires_(
              request,
              [
                'email',
                'request_id'
              ]
            );

          if (!result) {
            result =
              requestLandlordEmailLogin_(
                request.email || '',
                request.request_id || ''
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (action === 'landlord_email_login_verify') {
          result =
            landlordEmailAuthPostRequires_(
              request,
              [
                'challenge_id',
                'code',
                'request_id'
              ]
            );

          if (!result) {
            result =
              verifyLandlordEmailLogin_(
                request.challenge_id || '',
                request.code || '',
                request.request_id || ''
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (action === 'landlord_email_session_status') {
          result =
            landlordEmailAuthPostRequires_(
              request,
              [
                'landlord_session_token',
                'request_id'
              ]
            );

          // The status handler performs the full session/user/workspace/role
          // validation itself; resolving a principal first duplicates it.
          if (!result) {
            result =
              getLandlordEmailSessionStatus_(
                request.landlord_session_token || '',
                request.request_id || ''
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (action === 'landlord_email_session_revoke') {
          result =
            landlordEmailAuthPostRequires_(
              request,
              [
                'landlord_session_token',
                'request_id'
              ]
            ) ||
            resolveLandlordPrincipal_(
              request
            );

          if (result && result.success === true) {
            result =
              revokeLandlordEmailSession_(
                request.landlord_session_token || '',
                request.request_id || ''
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (useBridge && action === 'landlord_home') {
          result =
            landlordEmailAuthPostRequires_(
              request,
              [
                'landlord_session_token',
                'request_id'
              ]
            ) ||
            resolveLandlordPrincipal_(
              request,
              { require_onboarding: true }
            );
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              getWorkspaceLandlordHomeNativeByLineUid_(
                principal.data.principal_line_user_id
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (useBridge && action === 'landlord_home_bootstrap') {
          result =
            landlordEmailAuthPostRequires_(
              request,
              [
                'landlord_session_token',
                'request_id'
              ]
            ) ||
            resolveLandlordPrincipal_(
              request,
              { require_onboarding: true }
            );
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              getWorkspaceLandlordHomeBootstrapByLineUid_(
                principal.data.principal_line_user_id,
                request.section || '',
                request.read_view || ''
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (useBridge && action === 'landlord_tenants') {
          result =
            landlordEmailAuthPostRequires_(
              request,
              [
                'landlord_session_token',
                'request_id'
              ]
            ) ||
            resolveLandlordPrincipal_(
              request,
              { require_onboarding: true }
            );
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              getWorkspaceLandlordTenantsNativeByLineUid_(
                principal.data.principal_line_user_id,
                request.read_view || ''
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (action === 'landlord_subscription_init') {
          try {
            const principal = platformCoreResolveSubscriptionPrincipal_(request);
            result = getLandlordSubscriptionInitByPrincipal_(principal);
          } catch (_) {
            result = {
              success: false,
              code: 'SUBSCRIPTION_UNAVAILABLE',
              message: '暫時無法確認訂閱，請稍後重試',
              data: null
            };
          }
          return useBridge ? htmlBridgeOutput_(result, request.request_id || '') : jsonOutput_(result, '');
        }

        if (useBridge && action === 'landlord_properties_init') {
          result =
            landlordEmailAuthPostRequires_(
              request,
              [
                'landlord_session_token',
                'request_id'
              ]
            ) ||
            resolveLandlordPrincipal_(
              request,
              { require_onboarding: true }
            );
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              getLandlordPropertiesInitByLineUid_(
                principal.data.principal_line_user_id,
                request.include_archived || ''
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (useBridge && [
          'landlord_property_save',
          'landlord_property_archive',
          'landlord_room_save',
          'landlord_room_website_save',
          'landlord_room_account_toggle',
          'landlord_room_archive'
        ].indexOf(action) >= 0) {
          result =
            action === 'landlord_room_website_save' ? resolveRoomWebsitePrincipal_(request) : landlordEmailAuthPostRequires_(
              request,
              ['landlord_session_token', 'request_id']
            ) ||
            resolveLandlordPrincipal_(
              request,
              { require_onboarding: true }
            );

          if (result && result.success === true) {
            const principalLineUserId =
              String(result.data && result.data.principal_line_user_id || '').trim();
            const principalWorkspaceId =
              String(result.data && result.data.workspace_id || '').trim();

            if (!principalLineUserId || !principalWorkspaceId) {
              result = {
                success: false,
                code: 'AUTH_REQUIRED',
                message: '房東驗證結果缺少身份或管理團隊'
              };
            } else if (action === 'landlord_property_save') {
              result = saveLandlordPropertyByLineUid_(
                principalLineUserId,
                request.property_id || '',
                request.property_name || '',
                request.city || '',
                request.district || '',
                request.property_address || '',
                request.property_type || '',
                request.payment_account_id || '',
                request.note || '',
                principalWorkspaceId
              );
            } else if (action === 'landlord_property_archive') {
              result = archiveLandlordPropertyByLineUid_(
                principalLineUserId,
                request.property_id || '',
                request.archive_reason || '',
                principalWorkspaceId
              );
            } else if (action === 'landlord_room_website_save') {
              result = saveLandlordRoomWebsiteByLineUid_(principalLineUserId, request.room_id || '', request.room_website_url || '', principalWorkspaceId);
            } else if (action === 'landlord_room_save') {
              result = saveLandlordRoomByLineUid_(
                principalLineUserId,
                request.room_id || '',
                request.property_id || '',
                request.room_name || '',
                request.rent_amount || '',
                request.management_fee || '',
                request.electricity_fee_rate || '',
                request.equipment_fee_rate || '',
                request.equipment_fee_rate_summer || '',
                request.equipment_fee_rate_regular || '',
                request.payment_day || '',
                request.deposit_months || '',
                request.deposit_amount || '',
                request.room_status || '',
                request.note || '',
                principalWorkspaceId
              );
            } else if (action === 'landlord_room_account_toggle') {
              result = setLandlordRoomAccountToggleByLineUid_(
                principalLineUserId,
                request.room_id || '',
                request.enabled !== undefined && request.enabled !== null && request.enabled !== ''
                  ? request.enabled
                  : request.account_status || '',
                principalWorkspaceId
              );
            } else {
              result = archiveLandlordRoomByLineUid_(
                principalLineUserId,
                request.room_id || '',
                request.archive_reason || '',
                principalWorkspaceId
              );
            }
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (useBridge && action === 'landlord_room_center_init') {
          result =
            landlordEmailAuthPostRequires_(
              request,
              [
                'landlord_session_token',
                'request_id'
              ]
            ) ||
            resolveLandlordPrincipal_(
              request,
              { require_onboarding: true }
            );
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              getLandlordRoomCenterInitByLineUid_(
                principal.data.principal_line_user_id,
                request.include_archived || ''
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (useBridge && action === 'landlord_settings_init') {
          result =
            landlordEmailAuthPostRequires_(
              request,
              [
                'landlord_session_token',
                'request_id'
              ]
            ) ||
            resolveLandlordPrincipal_(
              request,
              { require_onboarding: true }
            );
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              getLandlordSettingsInitByLineUid_(
                principal.data.principal_line_user_id
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (
          useBridge &&
          action ===
            'landlord_settings_save_payment'
        ) {
          result =
            landlordEmailAuthPostRequires_(
              request,
              [
                'landlord_session_token',
                'request_id'
              ]
            ) ||
            resolveLandlordPrincipal_(
              request,
              { require_onboarding: true }
            );
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              saveLandlordSettingsPaymentByLineUid_(
                principal.data.principal_line_user_id,
                request.bank_code || '',
                request.bank_name || '',
                request.branch_name || '',
                request.bank_account || '',
                request.bank_account_name || '',
                request.payment_note || '',
                request.payment_account_id || '',
                request.account_name || '',
                request.activate || '',
                request.create_new || ''
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (
          useBridge &&
          action ===
            'landlord_settings_set_default_payment'
        ) {
          result =
            landlordEmailAuthPostRequires_(
              request,
              [
                'landlord_session_token',
                'request_id',
                'payment_account_id'
              ]
            ) ||
            resolveLandlordPrincipal_(
              request,
              { require_onboarding: true }
            );
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              setLandlordSettingsDefaultPaymentByLineUid_(
                principal.data.principal_line_user_id,
                request.payment_account_id || ''
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (
          useBridge &&
          action ===
            'landlord_settings_upload_payment_account_cover'
        ) {
          result =
            resolveLandlordPrincipal_(
              request,
              { require_onboarding: true }
            );

          if (
            result &&
            result.success === true
          ) {
            result =
              uploadLandlordPaymentAccountCover_(
                result,
                request
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        // Desktop Email sessions use the hidden iframe POST bridge for every
        // protected read. Keep these routes on the same server-side principal
        // resolution path as the existing home/properties handlers; otherwise
        // the request falls through to the LINE webhook response and the
        // browser waits until its bridge timeout.
        function resolveLandlordReadBridgePrincipal_() {
          return landlordEmailAuthPostRequires_(
            request,
            [
              'landlord_session_token',
              'request_id'
            ]
          ) ||
          resolveLandlordPrincipal_(
            request,
            { require_onboarding: true }
          );
        }

        if (useBridge && action === 'landlord_arrears') {
          result = resolveLandlordReadBridgePrincipal_();
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              getWorkspaceLandlordArrearsNativeByLineUid_(
                principal.data.principal_line_user_id
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (useBridge && action === 'landlord_payment_calendar') {
          result = resolveLandlordReadBridgePrincipal_();
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              getWorkspaceLandlordPaymentCalendarNativeByLineUid_(
                principal.data.principal_line_user_id
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (
          useBridge &&
          action ===
            'landlord_bill_test_archive_candidates'
        ) {
          result = resolveLandlordReadBridgePrincipal_();
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              getWorkspaceLandlordTestBillArchiveCandidatesByLineUid_(
                principal.data.principal_line_user_id
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (
          useBridge &&
          action ===
            'landlord_bill_manual_settlement_status'
        ) {
          result = resolveLandlordReadBridgePrincipal_();
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              getManualSettlementStatusByLineUid_(
                principal.data.principal_line_user_id,
                request.bill_id || ''
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        // Desktop Email write: the principal is resolved from the Email
        // session, then the Workspace proxy re-checks payment_write and the
        // cancellation core requires owner/admin under the script lock.
        if (useBridge && action === 'landlord_bill_void') {
          result = resolveLandlordReadBridgePrincipal_();
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              voidWorkspaceLandlordBillByLineUid_(
                principal.data.principal_line_user_id,
                String(request.bill_id || '').trim(),
                String(request.void_reason || '').trim()
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (useBridge && action === 'landlord_billing_init') {
          result = resolveLandlordReadBridgePrincipal_();
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              getLandlordBillingInitByLineUid_(
                principal.data.principal_line_user_id,
                request.bill_month || '',
                request.property_id || ''
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (
          useBridge &&
          action ===
            'landlord_contract_requests_init'
        ) {
          result = resolveLandlordReadBridgePrincipal_();
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              getWorkspaceLandlordContractRequestsInitByLineUid_(
                principal.data.principal_line_user_id
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (
          useBridge &&
          action ===
            'landlord_notifications_init'
        ) {
          result = resolveLandlordReadBridgePrincipal_();
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              getLandlordNotificationsInitByLineUid_(
                principal.data.principal_line_user_id,
                request.status_filter || 'all',
                request.event_filter || 'all'
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (
          useBridge &&
          action ===
            'landlord_payment_reports_init'
        ) {
          result = resolveLandlordReadBridgePrincipal_();
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              getWorkspaceLandlordPaymentReportsInitByLineUid_(
                principal.data.principal_line_user_id
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (
          useBridge &&
          action ===
            'landlord_revenue_dashboard_init'
        ) {
          result = resolveLandlordReadBridgePrincipal_();
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              getLandlordRevenueDashboardByLineUid_(
                principal.data.principal_line_user_id,
                {
                  range: request.range || '',
                  from_month: request.from_month || '',
                  to_month: request.to_month || '',
                  property_id: request.property_id || ''
                }
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (
          useBridge &&
          action ===
            'landlord_workspace_context'
        ) {
          result = resolveLandlordReadBridgePrincipal_();
          const principal =
            result && result.success === true
              ? result
              : null;

          if (principal) {
            result =
              getLandlordWorkspaceContextByLineUid_(
                principal.data.principal_line_user_id
              );
          }

          return htmlBridgeOutput_(
            result,
            request.request_id || ''
          );
        }

        if (useBridge) {
          // Reserved for POST-only landlord auth transports added in later
          // slices; unrelated JSON POST handlers below keep their JSON output.
        }
      }

      if (
        request &&
        String(request.v2_action || '')
          .trim() ===
          'landlord_contract_document_upload'
      ) {
        const principal = resolveLandlordPrincipal_(request, { require_onboarding: true });
        if (!principal || principal.success !== true) {
          return ContentService.createTextOutput(JSON.stringify(principal || lineRequestAuthRequired_()))
            .setMimeType(ContentService.MimeType.JSON);
        }
        const result =
          uploadLandlordContractDocumentByLineUid_(
            principal.data.principal_line_user_id || '',
            request.contract_id || '',
            request.tenant_id || '',
            request.document_type || '',
            request.file_name || '',
            request.mime_type || '',
            request.base64 || '',
            request.idempotency_key || '',
            request.note || ''
          );

        return ContentService
          .createTextOutput(
            JSON.stringify(result)
          )
          .setMimeType(ContentService.MimeType.JSON);
      }

      if (
        request &&
        String(request.v2_action || '')
          .trim() ===
          'tenant_contract_renewal_intent'
      ) {
        const verifiedIdentity = resolveVerifiedLineRequestIdentity_(request);
        const identity = verifiedIdentity.success
          ? lineTenantChannelDenied_(verifiedIdentity.data.sub) || verifiedIdentity
          : verifiedIdentity;
        if (!identity.success) {
          return ContentService.createTextOutput(JSON.stringify(identity))
            .setMimeType(ContentService.MimeType.JSON);
        }
        const result =
          landlordInitiatedContractUpdateRenewalIntentByLineUid_(
            identity.data.sub,
            request.contract_id || '',
            request.decision || ''
          );

        return ContentService
          .createTextOutput(
            JSON.stringify(result)
          )
          .setMimeType(ContentService.MimeType.JSON);
      }
    }

    // Native tenant-contract operations use short-lived, verified LIFF
    // exchanges. Preserve the existing signed legacy bridge and LINE webhook
    // fallback for all unrelated POST bodies.
    const result = tenantLiffSigningIsAuthRequest_(postBody)
      ? tenantLiffSigningHandleAuthPost_(postBody)
      : tenantLiffSigningIsInviteAuthRequest_(postBody)
        ? tenantLiffSigningHandleInviteAuthPost_(postBody)
      : landlordContractSigningReviewIsAuthRequest_(postBody)
        ? landlordContractSigningReviewHandleAuthPost_(postBody)
        : landlordContractSigningReviewIsExchangeRequest_(postBody)
          ? landlordContractSigningReviewHandleExchangePost_(postBody)
          : landlordInitialMeterIsRequest_(postBody)
            ? landlordInitialMeterHandlePost_(postBody)
          : contractPaperSigningIsRequest_(postBody)
            ? contractPaperSigningHandlePost_(postBody)
          : landlordPaperContractBackfillIsRequest_(postBody)
            ? landlordPaperContractBackfillHandlePost_(postBody)
          : landlordInitiatedContractIsRequest_(postBody)
            ? landlordInitiatedContractHandlePost_(postBody)
      : tenantContractArtifactIsUploadRequest_(postBody)
        ? tenantContractArtifactHandleUploadPost_(postBody)
        : tenantContractSigningIsSubmitRequest_(postBody)
          ? tenantContractSigningHandleSubmitPost_(postBody)
          : legacyContractSignedSyncIsRequest_(postBody)
            ? handleLegacyContractSignedSyncPost_(
                postBody,
                e.parameter && e.parameter.signature
                  ? e.parameter.signature
                  : ''
              )
            : handleLineWebhook_(postBody);

    return ContentService
      .createTextOutput(JSON.stringify(result))
      .setMimeType(ContentService.MimeType.JSON);

  } catch (err) {
    const errorResult = {
      success: false,
      code: 'DO_POST_ERROR',
      message: err && err.message ? err.message : String(err)
    };

    return ContentService
      .createTextOutput(JSON.stringify(errorResult))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    runtimeSnapshotFinish_();
  }
}

function resolveLandlordQuickLeaseBridgeAccess_(request, policy) {
  const missing = landlordEmailAuthPostRequires_(request || {}, [
    'landlord_session_token',
    'request_id'
  ]);
  if (missing) return missing;

  const principal = resolveLandlordPrincipal_(request, { require_onboarding: true });
  if (!principal || principal.success !== true || !principal.data) {
    return principal || landlordInitiatedContractError_('AUTH_REQUIRED', '請重新登入');
  }

  const data = principal.data;
  const access = {
    success: true,
    code: 'OK',
    source: data.source || 'email_session',
    line_user_id: data.principal_line_user_id || data.line_user_id || '',
    principal_line_user_id: data.principal_line_user_id || data.line_user_id || '',
    user: data.user || {},
    workspace: data.workspace || {},
    membership: data.membership || {}
  };
  access.permissions = typeof workspaceBuildPermissionView_ === 'function'
    ? workspaceBuildPermissionView_(access.membership)
    : {};
  if (
    typeof workspaceLandlordCheckPolicy_ !== 'function' ||
    !access.workspace ||
    !access.user ||
    !access.membership
  ) {
    return landlordInitiatedContractError_('WORKSPACE_ACCESS_MODULE_REQUIRED', '找不到 Workspace 權限模組');
  }
  const permission = workspaceLandlordCheckPolicy_(access, policy);
  if (!permission || permission.success !== true) {
    return landlordInitiatedContractError_(
      permission && permission.code || 'WORKSPACE_PERMISSION_DENIED',
      permission && permission.message || '沒有房東操作權限'
    );
  }
  return access;
}
