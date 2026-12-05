/**
 * CMWebs V2 帳單與抄表管理
 *
 * API:
 * - landlord_billing_init
 * - landlord_bills_generate
 *
 * 核心規則：
 * - 以 Workspace 隔離資料。
 * - 電費為次月收取：依帳單前一個月的用電月份決定設備耗損費。
 *   夏月範圍依房間／租約／Workspace 設定，不依收款月份判斷。
 * - 電費與耗損費都依本期用電度數計算。
 * - 已繳帳單禁止覆寫。
 * - 同房間、同月份只保留一筆正式帳單。
 *
 * 依賴：
 * - V2_WORKSPACES.gs
 * - V2_WORKSPACE_LANDLORD_ACCESS.gs
 * - V2_PROPERTY_ROOM_MANAGEMENT.gs
 * - V2_WORKSPACE_OPERATION_AUDIT.gs（選用）
 */

const V2_BILLING_SHEETS_ = {
  bills:
    'V2_bills',
  tenantBillView:
    'V2_tenant_bill_view',
  tenantHomeView:
    'V2_tenant_home_view',
  landlordTenantListView:
    'V2_landlord_tenant_list_view',
  landlordHomeView:
    'V2_landlord_home_view',
  properties:
    'V2_properties',
  rooms:
    'V2_rooms',
  contracts:
    'V2_contracts',
  tenants:
    'V2_tenants'
};


/**
 * 帳單與抄表頁初始化。
 */
function getLandlordBillingInitByLineUid_(
  lineUserId,
  billMonth,
  propertyId
) {
  try {
    billingRequireSchema_();

    const access =
      workspaceLandlordResolveAccess_(
        lineUserId,
        {
          require_onboarding:
            true
        }
      );

    if (!access.success) {
      return access;
    }

    billMonth =
      billingNormalizeBillMonth_(
        billMonth
      ) ||
      Utilities.formatDate(
        new Date(),
        'Asia/Taipei',
        'yyyy-MM'
      );

    propertyId =
      billingText_(
        propertyId
      );

    const ss =
      runtimeSpreadsheet_();

    const billingSettings =
      typeof settingsIntegrationGetWorkspaceSettings_ ===
        'function'
        ? settingsIntegrationGetWorkspaceSettings_(
            ss,
            access
          )
        : {
            default_payment_day:
              10,
            default_electricity_fee_rate:
              3,
            summer_equipment_fee_rate:
              3.5,
            regular_equipment_fee_rate:
              2.5,
            default_management_fee:
              0,
            summer_months:
              [
                6,
                7,
                8,
                9
              ],
            summer_months_label:
              '6–9 月'
          };

    const properties =
      billingGetWorkspaceRows_(
        ss.getSheetByName(
          V2_BILLING_SHEETS_
            .properties
        ),
        access
      )
        .filter(
          function (row) {
            return (
              billingText_(
                row.account_status ||
                row.property_status ||
                'active'
              ).toLowerCase() !==
              'archived'
            );
          }
        )
        .map(
          function (row) {
            return {
              property_id:
                billingText_(
                  row.property_id
                ),
              property_name:
                billingText_(
                  row.property_name
                ),
              city:
                billingText_(
                  row.city
                ),
              district:
                billingText_(
                  row.district
                )
            };
          }
        )
        .sort(
          function (a, b) {
            return billingCompareText_(
              a.property_name,
              b.property_name
            );
          }
        );

    const propertyIdMap = {};

    properties.forEach(
      function (property) {
        propertyIdMap[
          property.property_id
        ] = true;
      }
    );

    if (
      propertyId &&
      !propertyIdMap[
        propertyId
      ]
    ) {
      propertyId =
        '';
    }

    const roomRows =
      billingGetWorkspaceRoomRows_(
        ss,
        access,
        propertyIdMap
      )
        .filter(
          function (row) {
            if (
              billingText_(
                row.account_status ||
                'active'
              ).toLowerCase() ===
              'archived'
            ) {
              return false;
            }

            return (
              !propertyId ||
              billingText_(
                row.property_id
              ) ===
              propertyId
            );
          }
        );

    const contracts =
      billingGetWorkspaceRows_(
        ss.getSheetByName(
          V2_BILLING_SHEETS_
            .contracts
        ),
        access
      );

    billingAttachInitialMeterBaselines_(ss, access, contracts);
    billingAttachRenewalMeterPredecessors_(contracts);

    const tenants =
      billingGetWorkspaceRows_(
        ss.getSheetByName(
          V2_BILLING_SHEETS_
            .tenants
        ),
        access
      );

    const tenantMap = {};

    tenants.forEach(
      function (tenant) {
        tenantMap[
          billingText_(
            tenant.tenant_id
          )
        ] =
          tenant;
      }
    );

    // Legacy tenant rows may predate both scope columns. Read them only when
    // an authorized room AND authorized contract agree on the exact tenant.
    // Explicit foreign scope and duplicate identities never qualify.
    billingAttachAuthorizedLegacyTenants_(ss, roomRows, contracts, tenantMap);

    const bills =
      billingGetWorkspaceRows_(
        ss.getSheetByName(
          V2_BILLING_SHEETS_
            .bills
        ),
        access
      );

    /*
     * 舊資料有時只存在 V2_tenant_bill_view。
     * 正式帳單仍以 V2_bills 為準，但查找上期電錶時合併兩個來源。
     */
    const tenantBillViewRows =
      billingGetWorkspaceRows_(
        ss.getSheetByName(
          V2_BILLING_SHEETS_
            .tenantBillView
        ),
        access
      );

    const referenceBills =
      billingMergeReferenceBills_(
        bills,
        tenantBillViewRows
      );

    const billMonthDate =
      billingMonthStart_(
        billMonth
      );

    const monthEnd =
      billingMonthEnd_(
        billMonth
      );

    const contractRoomMap = {};

    contracts.forEach(
      function (contract) {
        if (
          !billingContractOverlapsMonth_(
            contract,
            billMonthDate,
            monthEnd
          )
        ) {
          return;
        }

        const roomId =
          billingText_(
            contract.room_id
          );

        if (!roomId) {
          return;
        }

        const existing =
          contractRoomMap[
            roomId
          ];

        if (
          !existing ||
          billingContractPriority_(
            contract
          ) >=
          billingContractPriority_(
            existing
          )
        ) {
          contractRoomMap[
            roomId
          ] =
            contract;
        }
      }
    );

    const existingBillMap = {};
    const previousBillMap = {};

    bills.forEach(
      function (bill) {
        const roomId =
          billingText_(
            bill.room_id
          );

        if (!roomId) {
          return;
        }

        const rowMonth =
          billingNormalizeBillMonth_(
            bill.bill_month
          );

        if (
          rowMonth ===
          billMonth
        ) {
          const existing =
            existingBillMap[
              roomId
            ];

          if (
            !existing ||
            billingRowUpdatedTime_(
              bill
            ) >=
            billingRowUpdatedTime_(
              existing
            )
          ) {
            existingBillMap[
              roomId
            ] =
              bill;
          }
        }
      }
    );

    referenceBills.forEach(
      function (bill) {
        const roomId =
          billingText_(
            bill.room_id
          );

        if (!roomId) {
          return;
        }

        const rowMonth =
          billingNormalizeBillMonth_(
            bill.bill_month
          );

        if (
          rowMonth &&
          rowMonth <
            billMonth
        ) {
          const existing =
            previousBillMap[
              roomId
            ];

          if (
            !existing ||
            billingNormalizeBillMonth_(
              existing.bill_month
            ) <
              rowMonth ||
            (
              billingNormalizeBillMonth_(
                existing.bill_month
              ) ===
                rowMonth &&
              billingRowUpdatedTime_(
                bill
              ) >=
                billingRowUpdatedTime_(
                  existing
                )
            )
          ) {
            previousBillMap[
              roomId
            ] =
              bill;
          }
        }
      }
    );

    const items =
      roomRows
        .map(
          function (room) {
            const roomId =
              billingText_(
                room.room_id
              );

            const reviewContract = billingResolveExpiredOccupancyReviewContract_(contracts, room, tenantMap, billingMonthEnd_(billMonth));
            const contract =
              contractRoomMap[
                roomId
              ] || reviewContract;

            if (!contract) {
              return null;
            }

            const tenantId =
              billingText_(
                contract.tenant_id ||
                room.current_tenant_id
              );

            const tenant =
              tenantMap[
                tenantId
              ] ||
              {};

            const existingBill =
              existingBillMap[
                roomId
              ] ||
              null;

            const previousBill =
              existingBill
                ? previousBillMap[roomId] || null
                : billingResolvePreviousBill_(
                    referenceBills,
                    roomId,
                    billMonth,
                    contract
                  );

            const item = billingBuildInitItem_(
              room,
              contract,
              tenant,
              existingBill,
              previousBill,
              billMonth,
              billingSettings
            );
            item.needs_occupancy_review = !!reviewContract && billingText_(reviewContract.contract_id) === billingText_(contract.contract_id);
            if (item.needs_occupancy_review && (!existingBill || billingNormalizePaymentStatus_(existingBill.payment_status) === 'unpaid')) {
              const previewRent = billingCalculateRentForBillMonth_(item.monthly_rent_amount, Object.assign({}, contract, {__billing_confirmed_occupied:true}), billMonth);
              item.rent_amount = previewRent.rent_amount;
              item.rent_is_prorated = previewRent.is_prorated;
            }
            return item;
          }
        )
        .filter(Boolean)
        .sort(
          function (a, b) {
            const propertyCompare =
              billingCompareText_(
                a.property_name,
                b.property_name
              );

            if (
              propertyCompare !==
              0
            ) {
              return propertyCompare;
            }

            return billingCompareText_(
              a.room_name,
              b.room_name
            );
          }
        );

    const summary = {
      billable_room_count:
        items.filter(function (item) { return !item.needs_occupancy_review; }).length,
      occupancy_review_count:
        items.filter(function (item) { return item.needs_occupancy_review; }).length,
      generated_count:
        items.filter(
          function (item) {
            return Boolean(
              item.existing_bill
            );
          }
        ).length,
      unpaid_count:
        items.filter(
          function (item) {
            return (
              item.existing_bill &&
              item.existing_bill
                .payment_status ===
                'unpaid'
            );
          }
        ).length,
      paid_count:
        items.filter(
          function (item) {
            return (
              item.existing_bill &&
              item.existing_bill
                .payment_status ===
                'paid'
            );
          }
        ).length,
      missing_meter_count:
        items.filter(
          function (item) {
            return (
              !item.existing_bill &&
              item.requires_meter
            );
          }
        ).length
    };

    return workspaceResult_(
      true,
      'OK',
      '帳單與抄表資料載入成功',
      {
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
        can_generate:
          billingCanGenerate_(
            access
          ),
        bill_month:
          billMonth,
        electricity_usage_month:
          billingElectricityUsageMonth_(billMonth),
        season:
          billingIsSummerMonth_(
            billingElectricityUsageMonth_(billMonth),
            billingSettings
          )
            ? 'summer'
            : 'regular',
        season_label:
          billingIsSummerMonth_(
            billingElectricityUsageMonth_(billMonth),
            billingSettings
          )
            ? (
                '夏月（' +
                billingSummerMonthsLabel_(
                  billingSettings
                ) +
                '）'
              )
            : '其他月份',
        billing_defaults:
          typeof settingsIntegrationBuildBillingDefaultsView_ ===
            'function'
            ? settingsIntegrationBuildBillingDefaultsView_(
                billingSettings
              )
            : billingSettings,
        selected_property_id:
          propertyId,
        properties:
          properties,
        summary:
          summary,
        diagnostics: {
          formal_bill_count:
            bills.length,
          tenant_bill_view_count:
            tenantBillViewRows.length,
          reference_bill_count:
            referenceBills.length
        },
        items:
          items
      }
    );

  } catch (error) {
    return workspaceResult_(
      false,
      'BILLING_INIT_ERROR',
      '帳單與抄表資料載入失敗：' +
        error.message
    );
  }
}


/**
 * 批次建立或更新帳單。
 *
 * itemsJson:
 * [
 *   {
 *     room_id: "R000001",
 *     selected: true,
 *     previous_meter: 100,
 *     current_meter_reading: 130,
 *     due_date: "2026-07-10",
 *     other_amount: 0,
 *     discount_amount: 0,
 *     note: ""
 *   }
 * ]
 */
function generateLandlordBillsByLineUid_(
  lineUserId,
  billMonth,
  itemsJson
) {
  const lock =
    LockService.getScriptLock();

  let locked = false;

  try {
    billingEnsureSchema_();

    const access =
      workspaceLandlordResolveAccess_(
        lineUserId,
        {
          require_onboarding:
            true
        }
      );

    if (!access.success) {
      return access;
    }

    const permission =
      billingRequireGenerate_(
        access
      );

    if (!permission.success) {
      return permission;
    }

    billMonth =
      billingNormalizeBillMonth_(
        billMonth
      );

    if (!billMonth) {
      return workspaceResult_(
        false,
        'INVALID_BILL_MONTH',
        '帳單月份格式不正確'
      );
    }

    const items =
      billingParseItemsJson_(
        itemsJson
      ).filter(
        function (item) {
          return (
            item &&
            item.selected !==
              false
          );
        }
      );

    if (
      items.length === 0
    ) {
      return workspaceResult_(
        false,
        'NO_BILL_ITEMS',
        '請至少選擇一個房間'
      );
    }

    lock.waitLock(
      25000
    );

    locked = true;

    const ss =
      runtimeSpreadsheet_();

    const billingSettings =
      typeof settingsIntegrationGetWorkspaceSettings_ ===
        'function'
        ? settingsIntegrationGetWorkspaceSettings_(
            ss,
            access
          )
        : {
            default_payment_day:
              10,
            default_electricity_fee_rate:
              3,
            summer_equipment_fee_rate:
              3.5,
            regular_equipment_fee_rate:
              2.5,
            default_management_fee:
              0,
            summer_months:
              [
                6,
                7,
                8,
                9
              ],
            summer_months_label:
              '6–9 月'
          };

    const propertyRows =
      billingGetWorkspaceRows_(
        ss.getSheetByName(
          V2_BILLING_SHEETS_
            .properties
        ),
        access
      );

    const propertyMap = {};

    propertyRows.forEach(
      function (row) {
        propertyMap[
          billingText_(
            row.property_id
          )
        ] =
          row;
      }
    );

    const roomRows =
      billingGetWorkspaceRoomRows_(
        ss,
        access,
        propertyMap
      );

    const roomMap = {};

    roomRows.forEach(
      function (row) {
        roomMap[
          billingText_(
            row.room_id
          )
        ] =
          row;
      }
    );

    const contractRows =
      billingGetWorkspaceRows_(
        ss.getSheetByName(
          V2_BILLING_SHEETS_
            .contracts
        ),
        access
      );

    billingAttachInitialMeterBaselines_(ss, access, contractRows);
    billingAttachRenewalMeterPredecessors_(contractRows);

    const tenantRows =
      billingGetWorkspaceRows_(
        ss.getSheetByName(
          V2_BILLING_SHEETS_
            .tenants
        ),
        access
      );

    const tenantMap = {};

    tenantRows.forEach(
      function (row) {
        tenantMap[
          billingText_(
            row.tenant_id
          )
        ] =
          row;
      }
    );

    const billSheet =
      ss.getSheetByName(
        V2_BILLING_SHEETS_
          .bills
      );

    billingAttachAuthorizedLegacyTenants_(ss, roomRows, contractRows, tenantMap);

    const billRows =
      billingGetWorkspaceRows_(
        billSheet,
        access
      );

    const monthStart =
      billingMonthStart_(
        billMonth
      );

    const monthEnd =
      billingMonthEnd_(
        billMonth
      );

    const actor =
      billingActor_(
        access
      );

    const generated = [];
    const skipped = [];
    const errors = [];
    const processedRoomIds = {};

    items.forEach(
      function (item) {
        const roomId =
          billingText_(
            item.room_id
          );

        try {
          if (!roomId) {
            throw new Error(
              '缺少房間 ID'
            );
          }

          const room =
            roomMap[
              roomId
            ];

          if (!room) {
            throw new Error(
              '找不到房間或無權限存取'
            );
          }

          if (processedRoomIds[roomId]) {
            skipped.push({
              room_id: roomId,
              room_name: billingText_(room.room_name),
              code: 'DUPLICATE_ROOM_SELECTION_SKIPPED',
              message: '重複選取同一房間，已略過重複項目'
            });
            return;
          }

          processedRoomIds[roomId] = true;

          const existingBill =
            billRows.find(
              function (bill) {
                return (
                  billingText_(
                    bill.room_id
                  ) ===
                    roomId &&
                  billingNormalizeBillMonth_(
                    bill.bill_month
                  ) ===
                    billMonth
                );
              }
            ) ||
            null;

          let contract =
            billingResolveRoomContractForMonth_(
              contractRows,
              roomId,
              monthStart,
              monthEnd
            );

          const reviewContract = billingResolveExpiredOccupancyReviewContract_(contractRows, room, tenantMap, monthEnd);
          if (reviewContract && (!contract || billingText_(reviewContract.contract_id) === billingText_(contract.contract_id))) {
            if (item.confirm_occupied_after_expiry !== true) {
              throw new Error('租約到期，請先確認房客仍續住後再更新帳單');
            }
            // Calculation-only confirmation. Never renew or modify the signed lease.
            contract = Object.assign({}, reviewContract, { __billing_confirmed_occupied: true });
          }

          if (!contract) {
            if (
              existingBill &&
              item.apply_initial_rent_credit !== true
            ) {
              skipped.push({
                room_id: roomId,
                room_name: billingText_(room.room_name),
                code: 'BILL_ALREADY_CREATED_LOCKED',
                message: '此房間本月帳單已建立，請至帳單管理更正'
              });
              return;
            }

            throw new Error(
              '此房間在帳單月份沒有有效租約'
            );
          }

          const existingBillIsUnpaid =
            existingBill &&
            billingNormalizePaymentStatus_(
              existingBill.payment_status
            ) === 'unpaid';

          const hasAutomaticInitialRentCredit =
            existingBillIsUnpaid &&
            billingText_(
              contract.initial_rent_paid_month
            ) === billingText_(billMonth) &&
            Math.max(
              0,
              Math.round(
                billingNumber_(
                  contract.initial_rent_paid_amount
                )
              )
            ) > 0;

          const editExistingBill = item.edit_existing_bill === true;
          if (editExistingBill) {
            if (!existingBill || !existingBillIsUnpaid ||
                billingText_(item.bill_id) !== billingText_(existingBill.bill_id) ||
                billingText_(existingBill.contract_id) !== billingText_(contract.contract_id) ||
                billingText_(existingBill.tenant_id) !== billingText_(contract.tenant_id)) {
              throw new Error('只能更正同一租約的未繳帳單；請重新載入核對帳單');
            }
            const expected = Number(item.expected_total_amount);
            if (item.expected_total_amount === undefined || item.expected_total_amount === null ||
                billingText_(item.expected_total_amount) === '' || !isFinite(expected) ||
                expected !== Number(existingBill.total_amount)) {
              throw new Error('帳單金額已變動，請重新載入再更正');
            }
          }

          if (
            existingBill &&
            item.apply_initial_rent_credit !== true &&
            !hasAutomaticInitialRentCredit &&
            !editExistingBill
          ) {
            skipped.push({
              room_id: roomId,
              room_name: billingText_(room.room_name),
              code: 'BILL_ALREADY_CREATED_LOCKED',
              message: '此房間本月帳單已建立，請至帳單管理更正'
            });
            return;
          }

          const tenantId =
            billingText_(
              contract.tenant_id ||
              room.current_tenant_id
            );

          const tenant =
            tenantMap[
              tenantId
            ] ||
            {};

          const referenceBillRows =
            billingMergeReferenceBills_(
              billRows,
              billingGetWorkspaceRows_(
                ss.getSheetByName(
                  V2_BILLING_SHEETS_
                    .tenantBillView
                ),
                access
              )
            );

          const previousBill =
            billingResolvePreviousBill_(
              referenceBillRows,
              roomId,
              billMonth,
              existingBill ? null : contract
            );

          const calculated =
            billingCalculateBill_(
              room,
              contract,
              tenant,
              existingBill,
              previousBill,
              billMonth,
              item,
              billingSettings
            );

          const now =
            new Date();

          let billId =
            existingBill
              ? billingText_(existingBill.bill_id)
              : workspaceNextId_(
                  billSheet,
                  'bill_id',
                  'B',
                  7
                );

          if (existingBill) {
            billingSetValues_(
              billSheet,
              existingBill.__row_number,
              Object.assign(
                {},
                calculated,
                {
                  bill_id: billId,
                  updated_at: now,
                  updated_by_user_id: actor.user_id,
                  updated_by_membership_id: actor.membership_id
                }
              )
            );
          } else {
            workspaceAppendObject_(
              billSheet,
              Object.assign(
                {
                  bill_id: billId,
                  created_at: now,
                  created_by_user_id: actor.user_id,
                  created_by_membership_id: actor.membership_id
                },
                calculated,
                {
                  updated_at: now,
                  updated_by_user_id: actor.user_id,
                  updated_by_membership_id: actor.membership_id
                }
              )
            );
          }

          calculated.bill_id = billId;

          billingSyncBillViews_(
            ss,
            access,
            calculated,
            now
          );

          billingSetValues_(
            ss.getSheetByName(
              V2_BILLING_SHEETS_
                .rooms
            ),
            room.__row_number,
            {
              latest_meter_reading:
                calculated
                  .current_meter_reading,
              latest_meter_bill_month:
                billMonth,
              updated_at:
                now
            }
          );

          generated.push({
            bill_id:
              billId,
            room_id:
              roomId,
            room_name:
              calculated.room_name,
            tenant_id:
              calculated.tenant_id,
            tenant_name:
              calculated.tenant_name,
            bill_month:
              billMonth,
            due_date:
              billingFormatDate_(
                calculated.due_date
              ),
            electricity_usage:
              calculated.electricity_usage,
            electricity_fee_rate:
              calculated.electricity_fee_rate,
            equipment_fee_rate:
              calculated.equipment_fee_rate,
            total_amount:
              calculated.total_amount,
            updated_existing:
              Boolean(existingBill),
            confirmed_occupied_after_expiry:
              contract.__billing_confirmed_occupied === true
          });

        } catch (itemError) {
          const itemFailure = {
            room_id:
              roomId,
            message:
              itemError.message
          };
          if (itemError.code) {
            itemFailure.code = itemError.code;
          }
          errors.push(itemFailure);
        }
      }
    );

    SpreadsheetApp.flush();

    if (
      generated.length >
        0
    ) {
      billingRefreshWorkspaceSummaries_(
        ss,
        access
      );
    }

    let teamNotification =
      null;

    if (
      generated.length >
        0 &&
      generated.some(
        function (item) {
          return item.updated_existing !== true;
        }
      ) &&
      typeof workspaceNotifyTeam_ ===
        'function'
    ) {
      try {
        const totalAmount =
          generated.reduce(
            function (sum, item) {
              return (
                sum +
                billingNumber_(
                  item.total_amount
                )
              );
            },
            0
          );

        const createdCount =
          generated.filter(
            function (item) {
              return (
                item.updated_existing !==
                true
              );
            }
          ).length;

        const updatedCount =
          generated.length -
          createdCount;

        const bodyLines = [
          '帳單月份：' +
            billMonth,
          '新增帳單：' +
            createdCount +
            ' 筆',
          '更新帳單：' +
            updatedCount +
            ' 筆',
          '帳單總額：NT$ ' +
            Math.round(
              totalAmount
            ).toLocaleString(
              'en-US'
            )
        ];

        if (
          skipped.length >
          0
        ) {
          bodyLines.push(
            '略過：' +
            skipped.length +
            ' 筆'
          );
        }

        if (
          errors.length >
          0
        ) {
          bodyLines.push(
            '失敗：' +
            errors.length +
            ' 筆'
          );
        }

        teamNotification =
          workspaceNotifyTeam_({
            workspace_id:
              billingText_(
                access.workspace &&
                access.workspace
                  .workspace_id
              ),

            landlord_id:
              billingText_(
                access.principal_landlord_id
              ),

            event_type:
              'bill_created',

            title:
              billMonth +
              ' 帳單已建立',

            body:
              bodyLines.join(
                '\n'
              ),

            target_type:
              'bill_batch',

            target_id:
              billMonth,

            action_url:
              'https://cmwebssaas-sudo.github.io/cmwebs-liff/landlord-bill-notifications.html?bill_month=' +
              encodeURIComponent(
                billMonth
              ),

            severity:
              errors.length >
                0
                ? 'warning'
                : 'info',

            source:
              'landlord_bills_generate',

            metadata: {
              bill_month:
                billMonth,

              generated_count:
                generated.length,

              created_count:
                createdCount,

              updated_count:
                updatedCount,

              skipped_count:
                skipped.length,

              error_count:
                errors.length,

              total_amount:
                totalAmount
            }
          });

      } catch (notificationError) {
        teamNotification = {
          success:
            false,

          code:
            'TEAM_NOTIFICATION_ERROR',

          message:
            notificationError.message
        };
      }
    }

    const result =
      workspaceResult_(
        errors.length === 0,
        errors.length === 0
          ? (
              generated.length === 0 &&
              skipped.length > 0
                ? 'BILLS_ALREADY_CREATED_LOCKED'
                : 'BILLS_GENERATED'
            )
          : (
              generated.length > 0
                ? 'BILLS_PARTIAL_SUCCESS'
                : 'BILLS_GENERATE_FAILED'
            ),
        errors.length === 0
          ? (
              generated.length === 0 &&
              skipped.length > 0
                ? '所選帳單均已建立，未修改任何資料'
                : '帳單已建立'
            )
          : (
              generated.length > 0
                ? '部分帳單已建立，部分失敗'
                : '帳單建立失敗'
            ),
        {
          bill_month:
            billMonth,
          generated_count:
            generated.length,
          skipped_count:
            skipped.length,
          error_count:
            errors.length,
          generated:
            generated,
          skipped:
            skipped,
          errors:
            errors,

          team_notification:
            teamNotification &&
            teamNotification.data
              ? teamNotification.data
              : teamNotification
        }
      );

    billingAudit_(
      access,
      'landlord_bills_generate',
      result,
      {
        target_type:
          'bill',
        target_id:
          generated.length === 1
            ? generated[0].bill_id
            : '',
        operation_status:
          errors.length === 0
            ? 'success'
            : 'partial',
        detail:
          'bill_month=' +
          billMonth +
          ', generated=' +
          generated.length +
          ', skipped=' +
          skipped.length +
          ', errors=' +
          errors.length +
          ', confirmed_occupied_rooms=' + generated.filter(function (bill) {
            return bill.confirmed_occupied_after_expiry;
          }).map(function (bill) { return bill.room_id; }).join('|')
      }
    );

    return result;

  } catch (error) {
    return workspaceResult_(
      false,
      'BILLS_GENERATE_ERROR',
      '帳單建立失敗：' +
        error.message
    );

  } finally {
    if (locked) {
      lock.releaseLock();
    }
  }
}


/**
 * 建立既有帳單的首月固定費用折抵結果。
 *
 * 既有資料可能已先折抵租金，導致帳單剩下管理費且 rent_amount
 * 已為 0；只要帳單已有首月租金折抵痕跡，就應補上管理費，而不是
 * 以 rent_amount === 0 誤判成無效帳單。
 */
function billingBuildInitialRentCreditUpdate_(bill) {
  const source = bill || {};
  const rentAmount = Math.max(
    0,
    Math.round(billingNumber_(source.rent_amount))
  );
  const managementFee = Math.max(
    0,
    Math.round(billingNumber_(source.management_fee))
  );
  const existingDiscount = Math.max(
    0,
    Math.round(billingNumber_(source.discount_amount))
  );
  const existingNote = billingText_(source.tenant_visible_note);
  const hasPriorInitialRentCredit =
    existingNote.indexOf('簽約時已收本月租金') >= 0 ||
    existingNote.indexOf('簽約時已收首月租金') >= 0;
  const hasCompleteInitialRentCredit =
    existingNote.indexOf('簽約時已收首月租金與管理費') >= 0;

  if (
    rentAmount <= 0 &&
    !(
      hasPriorInitialRentCredit &&
      existingDiscount > 0 &&
      managementFee > 0
    )
  ) {
    return {
      success: false,
      code: 'INVALID_RENT_AMOUNT',
      message: '帳單租金金額不合法，無法套用折抵'
    };
  }

  let subtotal = Math.round(
    billingNumber_(source.subtotal_amount)
  );
  if (subtotal <= 0) {
    subtotal = Math.round(
      rentAmount +
      managementFee +
      billingNumber_(source.electricity_amount) +
      billingNumber_(source.equipment_amount) +
      billingNumber_(source.other_amount)
    );
  }

  const currentFixedChargeAmount =
    rentAmount + managementFee;
  const priorRentPlusManagementFee =
    rentAmount <= 0 &&
    hasPriorInitialRentCredit &&
    !hasCompleteInitialRentCredit &&
    existingDiscount > 0
      ? existingDiscount + managementFee
      : 0;
  const fixedChargeAmount = Math.max(
    currentFixedChargeAmount,
    existingDiscount,
    priorRentPlusManagementFee
  );
  const discountAmount = Math.max(
    existingDiscount,
    fixedChargeAmount
  );
  const totalAmount = Math.max(
    0,
    subtotal - discountAmount
  );
  const creditNote = billingInitialRentPaidNote_(fixedChargeAmount);
  const tenantVisibleNote = existingNote
    ? existingNote.indexOf(creditNote) >= 0
      ? existingNote
      : existingNote + '\n' + creditNote
    : creditNote;

  return {
    success: true,
    fixed_charge_credit_amount: fixedChargeAmount,
    rent_credit_amount: Math.max(
      rentAmount,
      fixedChargeAmount - managementFee
    ),
    management_fee_credit_amount: Math.max(
      0,
      fixedChargeAmount - Math.max(rentAmount, existingDiscount)
    ),
    updated: {
      discount_amount: discountAmount,
      subtotal_amount: subtotal,
      total_amount: totalAmount,
      payment_status: totalAmount === 0 ? 'paid' : 'unpaid',
      tenant_visible_note: tenantVisibleNote
    }
  };
}


/**
 * 將已建立且尚未繳款帳單的租金標記為簽約時已收。
 *
 * 這是給既有 202 等紙本／現場簽約資料的明確人工補正入口；
 * 不推測任何付款，必須由有帳務權限的房東主動按下確認後才會寫入。
 * 折抵首月租金與管理費，電費、設備耗損費與其他費用保留。
 */
function applyLandlordInitialRentCreditByLineUid_(
  lineUserId,
  billId
) {
  const lock = LockService.getScriptLock();
  let locked = false;

  try {
    billingEnsureSchema_();

    const access = workspaceLandlordResolveAccess_(
      lineUserId,
      { require_onboarding: true }
    );

    if (!access.success) {
      return access;
    }

    const permission = billingRequireGenerate_(access);
    if (!permission.success) {
      return permission;
    }

    const safeBillId = billingText_(billId);
    if (!safeBillId) {
      return workspaceResult_(
        false,
        'INVALID_BILL_ID',
        '缺少帳單 ID'
      );
    }

    lock.waitLock(25000);
    locked = true;

    const ss = runtimeSpreadsheet_();
    const billSheet = ss.getSheetByName(V2_BILLING_SHEETS_.bills);
    const bill = billingGetWorkspaceRows_(billSheet, access).find(
      function (row) {
        return billingText_(row.bill_id) === safeBillId;
      }
    );

    if (!bill) {
      return workspaceResult_(
        false,
        'BILL_NOT_FOUND',
        '找不到指定帳單'
      );
    }

    if (
      typeof v2CanonicalBillIsVoided_ === 'function' &&
      v2CanonicalBillIsVoided_(bill)
    ) {
      return workspaceResult_(
        false,
        'BILL_VOIDED',
        '作廢帳單不可套用租金折抵'
      );
    }

    if (billingNormalizePaymentStatus_(bill.payment_status) !== 'unpaid') {
      return workspaceResult_(
        false,
        'BILL_NOT_UNPAID',
        '只有未繳帳單可以套用租金折抵'
      );
    }

    const adjustment = billingBuildInitialRentCreditUpdate_(bill);
    if (!adjustment.success) {
      return workspaceResult_(
        false,
        adjustment.code,
        adjustment.message
      );
    }

    const now = new Date();
    const updated = Object.assign({}, adjustment.updated, {
      updated_at: now,
      updated_by_user_id: billingText_(access.user.user_id),
      updated_by_membership_id: billingText_(access.membership.membership_id)
    });

    billingSetValues_(billSheet, bill.__row_number, updated);

    const updatedBill = Object.assign({}, bill, updated);
    billingSyncBillViews_(ss, access, updatedBill, now);
    SpreadsheetApp.flush();

    const result = workspaceResult_(
      true,
      'INITIAL_RENT_CREDIT_APPLIED',
      adjustment.updated.total_amount === 0
        ? '本筆首月租金與管理費已折抵，帳單已結清'
        : '本筆首月租金與管理費已折抵，剩餘電費／設備費等仍待繳',
      {
        bill_id: safeBillId,
        rent_credit_amount: adjustment.rent_credit_amount,
        management_fee_credit_amount: adjustment.management_fee_credit_amount,
        fixed_charge_credit_amount: adjustment.fixed_charge_credit_amount,
        total_amount: adjustment.updated.total_amount,
        payment_status: updated.payment_status
      }
    );

    billingAudit_(
      access,
      'landlord_bill_apply_initial_rent_credit',
      result,
      {
        target_type: 'bill',
        target_id: safeBillId,
        operation_status: 'success',
        detail: 'fixed_charge_credit=' + adjustment.fixed_charge_credit_amount +
          ',total=' + adjustment.updated.total_amount
      }
    );

    return result;
  } catch (error) {
    return workspaceResult_(
      false,
      'INITIAL_RENT_CREDIT_ERROR',
      '租金折抵失敗：' + error.message
    );
  } finally {
    if (locked) {
      lock.releaseLock();
    }
  }
}


/** Read only: attach a unique, exact lease checkin reading to request-local rows. */
function billingAttachInitialMeterBaselines_(ss, access, contracts) {
  const workspaceId = billingText_(access.workspace.workspace_id).toUpperCase();
  const sheet = ss.getSheetByName('V2_tenant_checkins');
  const checkins = sheet ? workspaceGetObjectsWithRow_(sheet) : [];
  const checkinsByContract = {};

  checkins.forEach(function (row) {
    // Include unscoped legacy rows only to block same-contract ambiguity.
    const ids = [row.workspace_id, row.contract_id]
      .map(function (value) { return billingText_(value).toUpperCase(); });
    if (!ids[1] || (ids[0] && ids[0] !== workspaceId)) {
      return;
    }
    const key = JSON.stringify([ids[0] || workspaceId, ids[1]]);
    if (!checkinsByContract[key]) {
      checkinsByContract[key] = [];
    }
    checkinsByContract[key].push(row);
  });

  (contracts || []).forEach(function (contract) {
    // Never carry an earlier request's attachment when the source is missing.
    contract.__billing_initial_meter_reading = null;
    const ids = [contract.workspace_id, contract.contract_id, contract.tenant_id, contract.room_id]
      .map(function (value) { return billingText_(value).toUpperCase(); });
    if (ids.some(function (value) { return !value; }) || ids[0] !== workspaceId) {
      return;
    }
    const matches = checkinsByContract[JSON.stringify(ids.slice(0, 2))] || [];
    if (matches.length !== 1) {
      return;
    }
    const checkin = matches[0];
    if (
      billingText_(checkin.workspace_id).toUpperCase() !== ids[0] ||
      billingText_(checkin.tenant_id).toUpperCase() !== ids[2] ||
      billingText_(checkin.room_id).toUpperCase() !== ids[3]
    ) {
      return;
    }
    contract.__billing_initial_meter_reading = billingParseMeterReading_(checkin.first_meter_reading);
  });
}


// A renewal continues the meter of the lease it renews (same tenant and room,
// linked by previous_contract_id), so its first bill starts from the last
// billed reading. Contracts have already passed Workspace authorization; a
// legacy predecessor with blank scope fields takes the renewal's.
function billingAttachRenewalMeterPredecessors_(contracts) {
  const key = function (value) { return billingText_(value).toUpperCase(); };
  const byId = {};
  (contracts || []).forEach(function (contract) {
    const id = key(contract.contract_id);
    if (!id) return;
    // A duplicated contract id is ambiguous and never links.
    byId[id] = Object.prototype.hasOwnProperty.call(byId, id) ? null : contract;
  });
  (contracts || []).forEach(function (contract) {
    const chain = [];
    const seen = {};
    seen[key(contract.contract_id)] = true;
    let current = contract;
    while (chain.length < 10) {
      const previousId = key(current.previous_contract_id || current.renewed_from_contract_id);
      const previous = previousId && !seen[previousId] ? byId[previousId] : null;
      if (
        !previous ||
        key(previous.tenant_id) !== key(contract.tenant_id) ||
        key(previous.room_id) !== key(contract.room_id)
      ) {
        break;
      }
      seen[previousId] = true;
      chain.push(Object.assign({}, previous, {
        workspace_id: previous.workspace_id || contract.workspace_id,
        landlord_id: previous.landlord_id || contract.landlord_id,
        __billing_meter_predecessors: []
      }));
      current = previous;
    }
    contract.__billing_meter_predecessors = chain;
  });
}

// ==================================================
// Billing calculations
// ==================================================

function billingCalculateRentForBillMonth_(
  monthlyRent,
  contract,
  billMonth
) {
  const monthlyRentAmount =
    Math.max(
      0,
      Math.round(
        billingNumber_(
          monthlyRent
        )
      )
    );

  const contractStart =
    billingDate_(
      contract && (
        contract.start_date ||
        contract.contract_start_date ||
        contract.lease_start_date
      )
    );

  const contractEnd =
    billingDate_(
      contract && (
        contract.end_date ||
        contract.contract_end_date ||
        contract.lease_end_date
      )
    );

  const monthStart =
    billingMonthStart_(
      billMonth
    );

  const monthEnd =
    billingMonthEnd_(
      billMonth
    );

  const daysInMonth =
    monthEnd.getDate();

  if (
    !contractStart ||
    !contractEnd ||
    contractStart.getTime() >
      contractEnd.getTime()
  ) {
    return {
      monthly_rent_amount:
        monthlyRentAmount,
      occupied_days:
        null,
      days_in_month:
        daysInMonth,
      rent_amount:
        monthlyRentAmount,
      is_prorated:
        false
    };
  }

  const occupiedStart =
    new Date(
      Math.max(
        contractStart.getTime(),
        monthStart.getTime()
      )
    );

  const occupiedEnd =
    new Date(
      Math.min(
        contract && contract.__billing_confirmed_occupied === true ? monthEnd.getTime() : contractEnd.getTime(),
        monthEnd.getTime()
      )
    );

  if (
    occupiedStart.getTime() >
    occupiedEnd.getTime()
  ) {
    return {
      monthly_rent_amount:
        monthlyRentAmount,
      occupied_days:
        0,
      days_in_month:
        daysInMonth,
      rent_amount:
        0,
      is_prorated:
        true
    };
  }

  const occupiedDays =
    Math.round(
      (
        occupiedEnd.getTime() -
        occupiedStart.getTime()
      ) /
      86400000
    ) +
    1;

  const isProrated =
    occupiedDays <
    daysInMonth;

  return {
    monthly_rent_amount:
      monthlyRentAmount,
    occupied_days:
      occupiedDays,
    days_in_month:
      daysInMonth,
    rent_amount:
      isProrated
        ? Math.round(
            monthlyRentAmount *
            occupiedDays /
            daysInMonth
          )
        : monthlyRentAmount,
    is_prorated:
      isProrated
  };
}

function billingInitialRentCreditForBillMonth_(
  contract,
  billMonth,
  rentAmount,
  managementFee
) {
  const paidMonth = billingText_(contract && contract.initial_rent_paid_month);
  const paidAmount = Math.max(
    0,
    Math.round(billingNumber_(contract && contract.initial_rent_paid_amount))
  );
  const calculatedRent = Math.max(0, Math.round(billingNumber_(rentAmount)));
  const calculatedManagementFee = Math.max(
    0,
    Math.round(billingNumber_(managementFee))
  );
  const calculatedFixedCharges =
    calculatedRent +
    calculatedManagementFee;

  if (
    !paidMonth ||
    paidMonth !== billingText_(billMonth) ||
    paidAmount <= 0 ||
    calculatedFixedCharges <= 0
  ) {
    return 0;
  }

  return Math.min(paidAmount, calculatedFixedCharges);
}

function billingHasInitialRentCreditForBillMonth_(contract, billMonth) {
  const paidMonth = billingText_(contract && contract.initial_rent_paid_month);
  const paidAmount = Math.max(
    0,
    Math.round(billingNumber_(contract && contract.initial_rent_paid_amount))
  );

  return Boolean(
    paidMonth &&
    paidMonth === billingText_(billMonth) &&
    paidAmount > 0
  );
}

function billingInitialRentPaidNote_(amount) {
  return '簽約時已收首月租金與管理費，本次帳單已折抵 NT$ ' + Math.round(amount).toLocaleString('en-US') + '。';
}

function billingAppendInitialRentPaidNote_(note, amount) {
  const currentNote = billingText_(note);

  if (amount <= 0) {
    return currentNote;
  }

  if (
    currentNote.indexOf('簽約時已收本月租金') >= 0 ||
    currentNote.indexOf('簽約時已收首月租金') >= 0
  ) {
    return currentNote;
  }

  const creditNote = billingInitialRentPaidNote_(amount);
  return currentNote
    ? currentNote + '\n' + creditNote
    : creditNote;
}


// Monthly utility consumption is collected the following month; rent stays current.
function billingElectricityUsageMonth_(billMonth) {
  const match = String(billMonth || '').match(/^(\d{4})-(\d{2})$/);
  if (!match || Number(match[2]) < 1 || Number(match[2]) > 12) return '';
  const month = Number(match[2]);
  return (month === 1 ? Number(match[1]) - 1 : Number(match[1])) + '-' +
    String(month === 1 ? 12 : month - 1).padStart(2, '0');
}

function billingBuildInitItem_(
  room,
  contract,
  tenant,
  existingBill,
  previousBill,
  billMonth,
  billingSettings
) {
  billingSettings =
    billingSettings ||
    {
      default_payment_day:
        10,
      default_electricity_fee_rate:
        3,
      summer_equipment_fee_rate:
        3.5,
      regular_equipment_fee_rate:
        2.5,
      default_management_fee:
        0,
      summer_months:
        [
          6,
          7,
          8,
          9
        ],
      summer_months_label:
        '6–9 月'
    };
  const propertyId =
    billingText_(
      room.property_id ||
      contract.property_id
    );

  const roomId =
    billingText_(
      room.room_id ||
      contract.room_id
    );

  const rentAmount =
    billingResolvePositiveNumber_(
      [
        room.rent_amount,
        contract.rent_amount,
        contract.monthly_rent
      ],
      0
    );

  const managementFee =
    billingResolveNonNegativeNumber_(
      [
        room.management_fee,
        contract.management_fee,
        contract.monthly_management_fee
      ],
      billingNumber_(
        billingSettings
          .default_management_fee
      )
    );

  const rentCalculation =
    billingCalculateRentForBillMonth_(
      rentAmount,
      contract,
      billMonth
    );

  const displayedRentAmount =
    existingBill && !(contract && contract.__billing_confirmed_occupied === true && billingNormalizePaymentStatus_(existingBill.payment_status) === 'unpaid')
      ? Math.max(
          0,
          Math.round(
            billingNumber_(
              existingBill.rent_amount
            )
          )
        )
      : rentCalculation.rent_amount;

  const electricityRate =
    billingResolvePositiveNumber_(
      [
        room.electricity_fee_rate,
        room.electricity_rate,
        contract.electricity_fee_rate,
        contract.electricity_rate,
        previousBill
          ? previousBill
              .electricity_fee_rate
          : ''
      ],
      billingNumber_(
        billingSettings
          .default_electricity_fee_rate
      )
    );

  const summerMonths =
    typeof settingsIntegrationResolveSummerMonths_ ===
      'function'
      ? settingsIntegrationResolveSummerMonths_(
          room.equipment_summer_months ||
          contract.equipment_summer_months,
          billingSettings
        )
      : (
          billingSettings.summer_months ||
          [
            6,
            7,
            8,
            9
          ]
        );

  const summerRate =
    billingResolvePositiveNumber_(
      [
        room.equipment_fee_rate_summer,
        room.summer_equipment_fee_rate,
        contract.equipment_fee_rate_summer,
        contract.summer_equipment_fee_rate
      ],
      billingNumber_(
        billingSettings
          .summer_equipment_fee_rate
      )
    );

  const regularRate =
    billingResolvePositiveNumber_(
      [
        room.equipment_fee_rate_regular,
        room.regular_equipment_fee_rate,
        room.non_summer_equipment_fee_rate,
        contract.equipment_fee_rate_regular,
        contract.regular_equipment_fee_rate,
        contract.non_summer_equipment_fee_rate
      ],
      billingNumber_(
        billingSettings
          .regular_equipment_fee_rate
      )
    );

  const electricityUsageMonth = billingElectricityUsageMonth_(billMonth);
  const equipmentRate =
    billingIsSummerMonth_(
      electricityUsageMonth,
      summerMonths
    )
      ? summerRate
      : regularRate;

  const meterResolution =
    billingResolvePreviousMeter_(
      room,
      existingBill,
      previousBill,
      billMonth,
      contract
    );

  const previousMeter =
    meterResolution.value;

  const paymentDay =
    billingResolvePaymentDay_(
      room,
      contract,
      billingSettings
    );

  const dueDate =
    existingBill &&
    billingDate_(
      existingBill.due_date
    )
      ? billingFormatDate_(
          existingBill.due_date
        )
      : billingDefaultDueDate_(
          billMonth,
          paymentDay
        );

  const tenantLineUserId =
    billingText_(
      contract.tenant_line_user_id ||
      tenant.tenant_line_user_id ||
      tenant.line_user_id
    );

  const existingBillIsUnpaid =
    existingBill &&
    billingNormalizePaymentStatus_(
      existingBill.payment_status
    ) === 'unpaid';

  const initialRentCredit =
    (!existingBill || existingBillIsUnpaid) &&
    billingHasInitialRentCreditForBillMonth_(
      contract,
      billMonth
    )
      ? billingInitialRentCreditForBillMonth_(
          contract,
          billMonth,
          existingBill
            ? displayedRentAmount
            : rentCalculation.rent_amount,
          managementFee
        )
      : 0;

  const existingDiscountAmount =
    existingBill
      ? Math.max(
          0,
          Math.round(
            billingNumber_(
              existingBill.discount_amount
            )
          )
        )
      : 0;

  const initialRentCreditNote =
    billingAppendInitialRentPaidNote_(
      existingBill
        ? existingBill.tenant_visible_note
        : '',
      initialRentCredit
    );

  return {
    room_id:
      roomId,
    room_name:
      billingText_(
        room.room_name ||
        contract.room_name
      ),
    property_id:
      propertyId,
    property_name:
      billingText_(
        room.property_name ||
        contract.property_name
      ),

    contract_id:
      billingText_(
        contract.contract_id
      ),
    tenant_id:
      billingText_(
        contract.tenant_id ||
        tenant.tenant_id
      ),
    tenant_name:
      billingText_(
        contract.tenant_name ||
        tenant.tenant_name ||
        tenant.name
      ),
    tenant_line_user_id:
      tenantLineUserId,

    rent_amount:
      displayedRentAmount,
    monthly_rent_amount:
      rentCalculation.monthly_rent_amount,
    rent_occupied_days:
      existingBill
        ? null
        : rentCalculation.occupied_days,
    rent_days_in_month:
      rentCalculation.days_in_month,
    rent_is_prorated:
      !existingBill &&
      rentCalculation.is_prorated,
    management_fee:
      managementFee,

    previous_meter:
      previousMeter,
    current_meter_reading:
      existingBill
        ? billingResolveCurrentMeter_(
            existingBill
          )
        : '',

    previous_meter_locked:
      meterResolution.locked,

    previous_meter_source:
      meterResolution.source,

    previous_meter_source_label:
      meterResolution.label,

    previous_bill_month:
      meterResolution.previous_bill_month,

    electricity_fee_rate:
      electricityRate,
    electricity_usage_month:
      electricityUsageMonth,
    equipment_fee_rate_summer:
      summerRate,
    equipment_fee_rate_regular:
      regularRate,
    equipment_fee_rate:
      equipmentRate,
    summer_months:
      summerMonths,

    summer_months_label:
      billingSummerMonthsLabel_(
        summerMonths
      ),

    season:
      billingIsSummerMonth_(
        electricityUsageMonth,
        summerMonths
      )
        ? 'summer'
        : 'regular',
    season_label:
      billingIsSummerMonth_(
        electricityUsageMonth,
        summerMonths
      )
        ? (
            '夏月（' +
            billingSummerMonthsLabel_(
              summerMonths
            ) +
            '）'
          )
        : '其他月份',

    due_date:
      dueDate,
    other_amount:
      existingBill
        ? billingNumber_(
            existingBill.other_amount
          )
        : 0,
    discount_amount:
      existingBill
        ? Math.max(
            existingDiscountAmount,
            initialRentCredit
          )
        : initialRentCredit,
    note:
      existingBill
        ? billingText_(
            existingBill.note
          )
        : '',
    tenant_visible_note:
      initialRentCreditNote,

    initial_rent_paid_month:
      billingText_(contract.initial_rent_paid_month),
    initial_rent_paid_amount:
      Math.max(
        0,
        Math.round(
          billingNumber_(contract.initial_rent_paid_amount)
        )
      ),
    initial_rent_credit_amount:
      initialRentCredit,

    requires_meter:
      (
        electricityRate > 0 ||
        equipmentRate > 0
      ),

    existing_bill:
      existingBill
        ? {
            bill_id:
              billingText_(
                existingBill.bill_id
              ),
            bill_status:
              billingText_(
                existingBill.bill_status ||
                'issued'
              ).toLowerCase(),
            payment_status:
              billingNormalizePaymentStatus_(
                existingBill
                  .payment_status
              ),
            sent_status:
              billingText_(
                existingBill.sent_status ||
                'not_sent'
              ).toLowerCase(),
            electricity_usage:
              billingNumber_(
                existingBill
                  .electricity_usage
              ),
            previous_meter:
              previousMeter,
            current_meter_reading:
              billingResolveCurrentMeter_(
                existingBill
              ),
            electricity_amount:
              billingNumber_(
                existingBill
                  .electricity_amount
              ),
            equipment_amount:
              billingNumber_(
                existingBill
                  .equipment_amount
              ),
            total_amount:
              billingNumber_(
                existingBill.total_amount
              ),
            due_date: dueDate,
            other_amount: billingNumber_(existingBill.other_amount),
            discount_amount: billingNumber_(existingBill.discount_amount),
            note: billingText_(existingBill.note),
            tenant_visible_note: billingText_(existingBill.tenant_visible_note)
          }
        : null
  };
}


function billingCalculateBill_(
  room,
  contract,
  tenant,
  existingBill,
  previousBill,
  billMonth,
  input,
  billingSettings
) {
  const item =
    billingBuildInitItem_(
      room,
      contract,
      tenant,
      existingBill,
      previousBill,
      billMonth,
      billingSettings
    );

  let previousMeter =
    item.previous_meter;

  if (!existingBill) {
    if (!item.previous_meter_locked) {
      previousMeter = billingParseMeterReading_(input.previous_meter);
    }
    if (billingParseMeterReading_(previousMeter) === null) {
      if (item.requires_meter) {
        const error = new Error(
          item.room_name + ' 缺少可靠的起始電表讀數，請到房客資料補填此租約的初始電表'
        );
        error.code = 'INITIAL_METER_READING_REQUIRED';
        throw error;
      }
      // Keep the existing zero-utility/prepaid billing arithmetic numeric.
      previousMeter = 0;
    }
  } else if (
    !item.previous_meter_locked &&
    billingText_(
      input.previous_meter
    ) !== ''
  ) {
    previousMeter =
      billingNumber_(
        input.previous_meter
      );
  }

  const currentMeterText =
    billingText_(
      input.current_meter_reading
    );

  if (
    item.requires_meter &&
    !currentMeterText
  ) {
    throw new Error(
      item.room_name +
      ' 尚未輸入本期電錶'
    );
  }

  const currentMeter =
    currentMeterText
      ? billingNumber_(
          currentMeterText
        )
      : previousMeter;

  if (
    currentMeter <
    previousMeter
  ) {
    throw new Error(
      item.room_name +
      ' 本期電錶不得小於上期電錶'
    );
  }

  const usage =
    Math.round(
      (
        currentMeter -
        previousMeter
      ) *
      1000
    ) /
    1000;

  const electricityAmount =
    Math.round(
      usage *
      item.electricity_fee_rate
    );

  const equipmentAmount =
    Math.round(
      usage *
      item.equipment_fee_rate
    );

  const otherAmount =
    Math.max(
      0,
      Math.round(
        billingNumber_(
          input.other_amount
        )
      )
    );

  const requestedDiscountAmount =
    Math.max(
      0,
      Math.round(
        billingNumber_(
          input.discount_amount
        )
      )
    );

  const existingBillIsUnpaid =
    existingBill &&
    billingNormalizePaymentStatus_(
      existingBill.payment_status
    ) === 'unpaid';

  const manuallyAppliedExistingRentCredit =
    existingBillIsUnpaid &&
    input &&
    input.apply_initial_rent_credit === true;

  const automaticExistingRentCredit =
    existingBillIsUnpaid
      ? billingInitialRentCreditForBillMonth_(
          contract,
          billMonth,
          item.rent_amount,
          item.management_fee
        )
      : 0;

  const initialRentCredit = existingBill
    ? Math.max(
        automaticExistingRentCredit,
        manuallyAppliedExistingRentCredit
          ? Math.min(
              Math.max(
                0,
                Math.round(
                  billingNumber_(existingBill.rent_amount) +
                  billingNumber_(existingBill.management_fee)
                )
              ),
              item.rent_amount +
              Math.max(0, billingNumber_(item.management_fee))
            )
          : 0
      )
    : billingInitialRentCreditForBillMonth_(
        contract,
        billMonth,
        item.rent_amount,
        item.management_fee
      );
  const discountAmount =
    initialRentCredit > 0
      ? Math.max(requestedDiscountAmount, initialRentCredit)
      : requestedDiscountAmount;

  if (
    !existingBill &&
    initialRentCredit > 0 &&
    requestedDiscountAmount < initialRentCredit
  ) {
    throw new Error(
      item.room_name +
      ' 已記錄簽約收款，本月租金折抵不得低於 NT$ ' +
      initialRentCredit.toLocaleString('en-US')
    );
  }

  const subtotal =
    Math.round(
      item.rent_amount +
      item.management_fee +
      electricityAmount +
      equipmentAmount +
      otherAmount
    );

  const totalAmount =
    Math.max(
      0,
      subtotal -
      discountAmount
    );

  const currentTenantVisibleNote =
    billingText_(input.tenant_visible_note);

  const tenantVisibleNote =
    initialRentCredit > 0
      ? (
          currentTenantVisibleNote.indexOf('簽約時已收本月租金') >= 0 ||
          currentTenantVisibleNote.indexOf('簽約時已收首月租金') >= 0
        )
        ? currentTenantVisibleNote
        : currentTenantVisibleNote
          ? currentTenantVisibleNote + '\n' + billingInitialRentPaidNote_(initialRentCredit)
          : billingInitialRentPaidNote_(initialRentCredit)
      : currentTenantVisibleNote;

  const dueDate =
    billingDate_(
      input.due_date
    );

  if (!dueDate) {
    throw new Error(
      item.room_name +
      ' 繳款期限格式不正確'
    );
  }

  const workspaceId =
    billingText_(
      contract.workspace_id ||
      room.workspace_id
    ).toUpperCase();

  return {
    workspace_id:
      workspaceId,
    landlord_id:
      billingText_(
        contract.landlord_id ||
        room.landlord_id
      ),
    landlord_line_user_id:
      billingText_(
        contract
          .landlord_line_user_id ||
        room.landlord_line_user_id
      ),

    tenant_id:
      item.tenant_id,
    tenant_user_id:
      billingText_(
        contract.tenant_user_id ||
        tenant.tenant_user_id ||
        tenant.user_id
      ),
    tenant_line_user_id:
      item.tenant_line_user_id,
    tenant_name:
      item.tenant_name,

    contract_id:
      item.contract_id,
    property_id:
      item.property_id,
    property_name:
      item.property_name,
    room_id:
      item.room_id,
    room_name:
      item.room_name,

    bill_month:
      billMonth,
    due_date:
      dueDate,

    rent_amount:
      Math.round(
        item.rent_amount
      ),
    management_fee:
      Math.round(
        item.management_fee
      ),

    previous_meter:
      previousMeter,
    current_meter_reading:
      currentMeter,
    electricity_usage:
      usage,

    electricity_fee_rate:
      item.electricity_fee_rate,
    equipment_fee_rate:
      item.equipment_fee_rate,
    equipment_fee_rate_summer:
      item.equipment_fee_rate_summer,
    equipment_fee_rate_regular:
      item.equipment_fee_rate_regular,
    equipment_fee_season:
      item.season,

    electricity_amount:
      electricityAmount,
    equipment_amount:
      equipmentAmount,
    other_amount:
      otherAmount,
    discount_amount:
      discountAmount,
    subtotal_amount:
      subtotal,
    total_amount:
      totalAmount,

    bill_status:
      'issued',
    payment_status:
      existingBill &&
      !(
        initialRentCredit > 0 &&
        existingBillIsUnpaid &&
        totalAmount === 0
      )
        ? billingNormalizePaymentStatus_(
            existingBill
              .payment_status
          )
        : initialRentCredit > 0 && totalAmount === 0
          ? 'paid'
          : 'unpaid',
    sent_status:
      existingBill
        ? billingText_(
            existingBill.sent_status ||
            'not_sent'
          ).toLowerCase()
        : 'not_sent',

    note:
      billingText_(
        input.note
      ),
    tenant_visible_note:
      tenantVisibleNote
  };
}


/** Unlike billingNumber_, missing or malformed meter readings are not zero. */
function billingParseMeterReading_(value) {
  if (typeof value !== 'number' && typeof value !== 'string') {
    return null;
  }
  const text = billingText_(value);
  if (!text) {
    return null;
  }
  const numericText = text.replace(/,/g, '').trim();
  if (!numericText) {
    return null;
  }
  const number = Number(numericText);
  return Number.isFinite(number) && number >= 0 ? number : null;
}


// ==================================================
// View synchronization
// ==================================================

function billingPreflightBillViews_(
  ss,
  access,
  bill
) {
  const projectionWorkspaceId =
    billingText_(
      access &&
      access.workspace &&
      access.workspace.workspace_id
    );
  const tenantBillSheet =
    ss.getSheetByName(
      V2_BILLING_SHEETS_
        .tenantBillView
    );
  const tenantHomeSheet =
    ss.getSheetByName(
      V2_BILLING_SHEETS_
        .tenantHomeView
    );

  billingResolveUpsertByIdTarget_(
    tenantBillSheet,
    'bill_id',
    bill.bill_id,
    bill
  );

  billingFindByTenantId_(
    tenantHomeSheet,
    bill.tenant_id,
    projectionWorkspaceId
  );

  workspaceGetObjectsWithRow_(
    ss.getSheetByName(
      V2_BILLING_SHEETS_
        .landlordTenantListView
    )
  );
}


function billingSelectLatestTenantBill_(
  tenantBills
) {
  return (tenantBills || []).reduce(
    function (latest, bill) {
      if (!latest) {
        return bill;
      }

      const latestMonth =
        billingNormalizeBillMonth_(
          latest.bill_month
        );
      const billMonth =
        billingNormalizeBillMonth_(
          bill.bill_month
        );

      if (billMonth !== latestMonth) {
        return billMonth > latestMonth
          ? bill
          : latest;
      }

      return billingNumber_(
        bill.__row_number
      ) >
        billingNumber_(
          latest.__row_number
        )
        ? bill
        : latest;
    },
    null
  );
}

function billingSyncBillViews_(
  ss,
  access,
  bill,
  now
) {
  const tenantBillSheet =
    ss.getSheetByName(
      V2_BILLING_SHEETS_
        .tenantBillView
    );

  const tenantHomeSheet =
    ss.getSheetByName(
      V2_BILLING_SHEETS_
        .tenantHomeView
    );

  const landlordTenantSheet =
    ss.getSheetByName(
      V2_BILLING_SHEETS_
        .landlordTenantListView
    );

  const viewValues =
    Object.assign(
      {},
      bill,
      {
        line_user_id:
          bill
            .tenant_line_user_id ||
          '',
        user_id:
          bill.tenant_user_id ||
          '',
        updated_at:
          now
      }
    );

  billingUpsertById_(
    tenantBillSheet,
    'bill_id',
    bill.bill_id,
    viewValues,
    {
      allowSameWorkspaceDuplicates: true
    }
  );

  const allBills =
    billingGetWorkspaceRows_(
      ss.getSheetByName(
        V2_BILLING_SHEETS_
          .bills
      ),
      access
    );

  const tenantBills =
    allBills.filter(
      function (row) {
        return (
          billingText_(
            row.tenant_id
          ) ===
          bill.tenant_id
        );
      }
    );

  const latestBill =
    billingSelectLatestTenantBill_(
      tenantBills
    ) || bill;

  const unpaidBills =
    tenantBills.filter(
      function (row) {
        return (
          billingNormalizePaymentStatus_(
            row.payment_status
          ) ===
          'unpaid' &&
          !v2CanonicalBillIsVoided_(
            row
          )
        );
      }
    );

  const unpaidTotal =
    unpaidBills.reduce(
      function (sum, row) {
        return (
          sum +
          billingNumber_(
            row.total_amount
          )
        );
      },
      0
    );

  const projectionWorkspaceId =
    billingText_(
      access &&
      access.workspace &&
      access.workspace.workspace_id
    );

  const tenantHomeRow =
    billingFindByTenantId_(
      tenantHomeSheet,
      bill.tenant_id,
      projectionWorkspaceId
    );

  if (tenantHomeRow) {
    billingSetValues_(
      tenantHomeSheet,
      tenantHomeRow.__row_number,
      {
        line_user_id:
          bill
            .tenant_line_user_id ||
          tenantHomeRow
            .line_user_id ||
          '',
        tenant_line_user_id:
          bill
            .tenant_line_user_id ||
          tenantHomeRow
            .tenant_line_user_id ||
          '',
        latest_bill_month:
          latestBill.bill_month,
        latest_due_date:
          latestBill.due_date,
        latest_total_amount:
          latestBill.total_amount,
        latest_payment_status:
          latestBill.payment_status,
        unpaid_bill_count:
          unpaidBills.length,
        unpaid_total_amount:
          unpaidTotal,
        updated_at:
          now
      }
    );
  }

  const landlordTenantRows =
    workspaceGetObjectsWithRow_(
      landlordTenantSheet
    ).filter(
      function (row) {
        const rowWorkspaceId =
          billingText_(
            row.workspace_id
          ).toUpperCase();

        return (
          billingText_(
            row.tenant_id
          ) ===
            bill.tenant_id &&
          (
            !rowWorkspaceId ||
            rowWorkspaceId ===
              billingText_(
                projectionWorkspaceId
              ).toUpperCase()
          )
        );
      }
    );

  landlordTenantRows.forEach(
    function (row) {
      billingSetValues_(
        landlordTenantSheet,
        row.__row_number,
        {
          tenant_line_user_id:
            bill
              .tenant_line_user_id ||
            row
              .tenant_line_user_id ||
            '',
          latest_bill_month:
            latestBill.bill_month,
          latest_due_date:
            latestBill.due_date,
          latest_total_amount:
            latestBill.total_amount,
          latest_payment_status:
            latestBill.payment_status,
          unpaid_bill_count:
            unpaidBills.length,
          unpaid_total_amount:
            unpaidTotal,
          updated_at:
            now
        }
      );
    }
  );

}


function billingRefreshWorkspaceSummaries_(
  ss,
  access
) {
  const bills =
    billingGetWorkspaceRows_(
      ss.getSheetByName(
        V2_BILLING_SHEETS_
          .bills
      ),
      access
    );

  const unpaid =
    bills.filter(
      function (bill) {
        return (
          billingNormalizePaymentStatus_(
            bill.payment_status
          ) ===
          'unpaid' &&
          !v2CanonicalBillIsVoided_(
            bill
          )
        );
      }
    );

  const latestMonth =
    bills.reduce(
      function (latest, bill) {
        const month =
          billingNormalizeBillMonth_(
            bill.bill_month
          );

        return (
          month &&
          month > latest
        )
          ? month
          : latest;
      },
      ''
    );

  const unpaidTotal =
    unpaid.reduce(
      function (sum, bill) {
        return (
          sum +
          billingNumber_(
            bill.total_amount
          )
        );
      },
      0
    );

  const sheet =
    ss.getSheetByName(
      V2_BILLING_SHEETS_
        .landlordHomeView
    );

  if (!sheet) {
    return;
  }

  const workspaceId =
    billingText_(
      access.workspace
        .workspace_id
    ).toUpperCase();

  workspaceGetObjectsWithRow_(
    sheet
  ).forEach(
    function (row) {
      const rowWorkspaceId =
        billingText_(
          row.workspace_id
        ).toUpperCase();

      const lineUserId =
        billingText_(
          row.line_user_id ||
          row.landlord_line_user_id
        );

      if (
        (
          rowWorkspaceId &&
          rowWorkspaceId ===
            workspaceId
        ) ||
        (
          !rowWorkspaceId &&
          lineUserId ===
            billingText_(
              access.principal_line_user_id
            )
        )
      ) {
        billingSetValues_(
          sheet,
          row.__row_number,
          {
            latest_bill_month:
              latestMonth,
            unpaid_bill_count:
              unpaid.length,
            unpaid_total_amount:
              unpaidTotal,
            updated_at:
              new Date()
          }
        );
      }
    }
  );
}


function billingUpsertById_(
  sheet,
  idHeader,
  idValue,
  values,
  options
) {
  if (!sheet) {
    return;
  }

  if (
    options &&
    options.allowSameWorkspaceDuplicates === true
  ) {
    const matches =
      workspaceGetObjectsWithRow_(
        sheet
      ).filter(
        function (row) {
          return (
            billingText_(
              row[idHeader]
            ) ===
            billingText_(
              idValue
            )
          );
        }
      );
    const requestedWorkspaceId =
      billingText_(
        values && values.workspace_id
      ).toUpperCase();
    const workspaceIds = [];

    matches.forEach(function (row) {
      const workspaceId =
        billingText_(
          row.workspace_id
        ).toUpperCase();

      if (
        workspaceId &&
        workspaceIds.indexOf(workspaceId) === -1
      ) {
        workspaceIds.push(workspaceId);
      }
    });

    if (
      (
        requestedWorkspaceId &&
        workspaceIds.some(
          function (workspaceId) {
            return workspaceId !== requestedWorkspaceId;
          }
        )
      ) ||
      (
        !requestedWorkspaceId &&
        workspaceIds.length > 1
      )
    ) {
      throw new Error(
        sheet.getName() +
        ' 的 ' +
        idHeader +
        ' canonical key 衝突'
      );
    }

    if (matches.length > 0) {
      matches.forEach(function (row) {
        billingSetValues_(
          sheet,
          row.__row_number,
          values
        );
      });

      return;
    }

    workspaceAppendObject_(
      sheet,
      values
    );

    return;
  }

  const existing =
    billingResolveUpsertByIdTarget_(
      sheet,
      idHeader,
      idValue,
      values
    );

  if (existing) {
    billingSetValues_(
      sheet,
      existing.__row_number,
      values
    );

    return;
  }

  workspaceAppendObject_(
    sheet,
    values
  );
}


function billingResolveUpsertByIdTarget_(
  sheet,
  idHeader,
  idValue,
  values
) {
  if (!sheet) {
    return null;
  }

  const matches =
    workspaceGetObjectsWithRow_(
      sheet
    ).filter(
      function (row) {
        return (
          billingText_(
            row[idHeader]
          ) ===
          billingText_(
            idValue
          )
        );
      }
    );
  const workspaceId =
    billingText_(
      values && values.workspace_id
    ).toUpperCase();
  const conflicts =
    matches.filter(function (row) {
      const rowWorkspaceId =
        billingText_(
          row.workspace_id
        ).toUpperCase();

      return (
        workspaceId &&
        rowWorkspaceId &&
        rowWorkspaceId !== workspaceId
      );
    });

  if (
    matches.length > 1 ||
    conflicts.length > 0
  ) {
    throw new Error(
      sheet.getName() +
      ' 的 ' +
      idHeader +
      ' canonical key 衝突'
    );
  }

  const existing = matches[0] || null;

  return existing;
}


function billingFindByTenantId_(
  sheet,
  tenantId,
  workspaceId
) {
  if (!sheet) {
    return null;
  }

  workspaceId =
    billingText_(
      workspaceId
    ).toUpperCase();

  const matches =
    workspaceGetObjectsWithRow_(
      sheet
    ).filter(
    function (row) {
      const rowWorkspaceId =
        billingText_(
          row.workspace_id
        ).toUpperCase();

      return (
        billingText_(
          row.tenant_id
        ) ===
        billingText_(
          tenantId
        ) &&
        (
          !workspaceId ||
          !rowWorkspaceId ||
          rowWorkspaceId === workspaceId
        )
      );
    }
  );

  if (matches.length > 1) {
    throw new Error(
      'V2_tenant_home_view 的 Workspace canonical key 衝突'
    );
  }

  return matches[0] || null;
}


// ==================================================
// Workspace data helpers
// ==================================================

function billingBillMatchesAccessScope_(
  bill,
  access
) {
  const workspaceId =
    billingText_(
      access &&
      access.workspace &&
      access.workspace.workspace_id
    ).toUpperCase();
  const billWorkspaceId =
    billingText_(
      bill &&
      bill.workspace_id
    ).toUpperCase();

  if (billWorkspaceId) {
    return billWorkspaceId === workspaceId;
  }

  const billLandlordId =
    billingText_(
      bill &&
      bill.landlord_id
    ).toUpperCase();

  if (!billLandlordId) {
    return false;
  }

  return (
    (access.principals || [])
      .map(
        function (principal) {
          return billingText_(
            principal &&
            principal.landlord_id
          ).toUpperCase();
        }
      )
      .filter(Boolean)
      .indexOf(billLandlordId) >= 0
  );
}


function billingGetWorkspaceRows_(
  sheet,
  access
) {
  if (!sheet) {
    return [];
  }

  const isBillSheet =
    typeof sheet.getName ===
      'function' &&
    sheet.getName() ===
      V2_BILLING_SHEETS_
        .bills;

  if (isBillSheet) {
    return workspaceGetObjectsWithRow_(
      sheet
    ).filter(
      function (bill) {
        return billingBillMatchesAccessScope_(
          bill,
          access
        );
      }
    );
  }

  const workspaceId =
    billingText_(
      access.workspace
        .workspace_id
    ).toUpperCase();

  const landlordIds =
    (
      access.principals || []
    )
      .map(
        function (principal) {
          return billingText_(
            principal.landlord_id
          );
        }
      )
      .filter(Boolean);

  return workspaceGetObjectsWithRow_(
    sheet
  ).filter(
    function (row) {
      const rowWorkspaceId =
        billingText_(
          row.workspace_id
        ).toUpperCase();

      if (rowWorkspaceId) {
        return (
          rowWorkspaceId ===
          workspaceId
        );
      }

      const landlordId =
        billingText_(
          row.landlord_id
        );

      return (
        landlordId &&
        landlordIds.indexOf(
          landlordId
        ) >= 0
      );
    }
  );
}


function billingGetWorkspaceRoomRows_(
  ss,
  access,
  propertyIdMap
) {
  const sheet =
    ss.getSheetByName(
      V2_BILLING_SHEETS_
        .rooms
    );

  if (!sheet) {
    return [];
  }

  const workspaceId =
    billingText_(
      access.workspace
        .workspace_id
    ).toUpperCase();

  const landlordIds =
    (
      access.principals || []
    )
      .map(
        function (principal) {
          return billingText_(
            principal.landlord_id
          );
        }
      )
      .filter(Boolean);

  return workspaceGetObjectsWithRow_(
    sheet
  ).filter(
    function (row) {
      if (['inactive', 'closed', 'disabled', 'archived'].indexOf(
        billingText_(row.account_status).toLowerCase()
      ) >= 0) return false;
      const rowWorkspaceId =
        billingText_(
          row.workspace_id
        ).toUpperCase();

      const propertyId =
        billingText_(
          row.property_id
        );

      const landlordId =
        billingText_(
          row.landlord_id
        );

      return (
        rowWorkspaceId ===
          workspaceId ||
        (
          propertyId &&
          propertyIdMap[
            propertyId
          ]
        ) ||
        (
          !rowWorkspaceId &&
          landlordId &&
          landlordIds.indexOf(
            landlordId
          ) >= 0
        )
      );
    }
  );
}


// ==================================================
// Contract and bill resolution
// ==================================================

function billingMergeReferenceBills_(
  formalBills,
  viewBills
) {
  const map = {};

  function addRow(
    row,
    priority
  ) {
    const roomId =
      billingText_(
        row.room_id
      );

    const month =
      billingNormalizeBillMonth_(
        row.bill_month
      );

    if (
      !roomId ||
      !month
    ) {
      return;
    }

    const billId =
      billingText_(
        row.bill_id
      );

    const key =
      billId
        ? 'id:' + billId
        : (
            'room:' +
            roomId +
            ':month:' +
            month
          );

    const existing =
      map[
        key
      ];

    if (
      !existing ||
      priority >
        existing.__source_priority ||
      (
        priority ===
          existing.__source_priority &&
        billingRowUpdatedTime_(
          row
        ) >=
          billingRowUpdatedTime_(
            existing
          )
      )
    ) {
      map[
        key
      ] =
        Object.assign(
          {},
          row,
          {
            __source_priority:
              priority
          }
        );
    }
  }

  (
    viewBills || []
  ).forEach(
    function (row) {
      addRow(
        row,
        1
      );
    }
  );

  (
    formalBills || []
  ).forEach(
    function (row) {
      addRow(
        row,
        2
      );
    }
  );

  return Object.keys(
    map
  ).map(
    function (key) {
      return map[
        key
      ];
    }
  );
}


function billingResolvePreviousMeter_(
  room,
  existingBill,
  previousBill,
  billMonth,
  contract
) {
  if (
    existingBill && contract &&
    [existingBill.workspace_id, existingBill.contract_id, existingBill.tenant_id, existingBill.room_id]
      .every(function (value) { return billingText_(value) !== ''; })
  ) {
    const snapshotPrevious = billingParseMeterReading_(existingBill.previous_meter);
    if (snapshotPrevious !== null) {
      // A complete issued snapshot, including a real zero, is immutable.
      return {
        value: snapshotPrevious,
        locked: true,
        source: 'existing_bill',
        label: '本期既有帳單',
        previous_bill_month: previousBill ? billingNormalizeBillMonth_(previousBill.bill_month) : ''
      };
    }
  }

  if (!existingBill && contract) {
    const previousCurrent = billingResolveCurrentMeter_(previousBill, true);
    if (
      previousCurrent !== '' &&
      billingPreviousBillMatchesOwnContract_(previousBill, contract, billMonth)
    ) {
      const month = billingNormalizeBillMonth_(previousBill.bill_month);
      return {
        value: previousCurrent,
        locked: true,
        source: 'previous_bill',
        label: '同租約前期帳單 ' + month,
        previous_bill_month: month
      };
    }
    const initialMeter = billingParseMeterReading_(contract.__billing_initial_meter_reading);
    if (initialMeter !== null) {
      return {
        value: initialMeter,
        locked: true,
        source: 'initial_meter',
        label: '同租約入住初始電表',
        previous_bill_month: ''
      };
    }
    if (
      previousCurrent !== '' &&
      billingPreviousBillMatchesPredecessor_(previousBill, contract, billMonth)
    ) {
      const month = billingNormalizeBillMonth_(previousBill.bill_month);
      return {
        value: previousCurrent,
        locked: true,
        source: 'previous_bill',
        label: '續約前租約帳單 ' + month,
        previous_bill_month: month
      };
    }
    return {
      value: '',
      locked: false,
      source: 'manual',
      label: '請到房客資料補填此租約的初始電表',
      previous_bill_month: ''
    };
  }

  const existingPrevious =
    billingResolveMeterCandidate_(
      existingBill
        ? [
            existingBill.previous_meter,
            existingBill.previous_meter_reading,
            existingBill.last_meter_reading,
            existingBill.prior_meter,
            existingBill.start_meter,
            existingBill.beginning_meter,
            existingBill['上期電錶'],
            existingBill['上期電表'],
            existingBill['上月電錶'],
            existingBill['上月電表']
          ]
        : []
    );

  const previousCurrent =
    billingResolveCurrentMeter_(
      previousBill
    );

  const hasPreviousCurrent =
    Boolean(
      previousBill
    ) &&
    previousCurrent !==
      '' &&
    previousCurrent !==
      null;

  const previousBillMonth =
    previousBill
      ? billingNormalizeBillMonth_(
          previousBill.bill_month
        )
      : '';

  const roomLatestMonth =
    billingNormalizeBillMonth_(
      room.latest_meter_bill_month
    );

  const roomLatest =
    (
      roomLatestMonth &&
      roomLatestMonth <
        billMonth
    )
      ? billingResolveMeterCandidate_(
          [
            room.latest_meter_reading,
            room.current_meter_reading,
            room.last_meter_reading,
            room.meter_reading
          ]
        )
      : null;

  /*
   * 舊匯入帳單常把 previous_meter 留成 0，
   * 但前一個月的 current meter 是完整的。
   * 有前期資料時優先使用前期 current meter。
   */
  if (
    hasPreviousCurrent &&
    (
      existingPrevious ===
        null ||
      existingPrevious <=
        0
    )
  ) {
    return {
      value:
        previousCurrent,
      locked:
        true,
      source:
        'previous_bill',
      label:
        '前期帳單 ' +
        previousBillMonth,
      previous_bill_month:
        previousBillMonth
    };
  }

  if (
    existingPrevious !==
    null
  ) {
    return {
      value:
        existingPrevious,
      locked:
        existingPrevious > 0,
      source:
        'existing_bill',
      label:
        '本期既有帳單',
      previous_bill_month:
        previousBill
          ? billingNormalizeBillMonth_(
              previousBill.bill_month
            )
          : ''
    };
  }

  if (
    hasPreviousCurrent
  ) {
    return {
      value:
        previousCurrent,
      locked:
        true,
      source:
        'previous_bill',
      label:
        '前期帳單 ' +
        previousBillMonth,
      previous_bill_month:
        previousBillMonth
    };
  }

  if (
    roomLatest !==
    null
  ) {
    return {
      value:
        roomLatest,
      locked:
        true,
      source:
        'room_latest',
      label:
        '房間最近抄表 ' +
        roomLatestMonth,
      previous_bill_month:
        roomLatestMonth
    };
  }

  return {
    value:
      0,
    locked:
      false,
    source:
      'manual',
    label:
      '首次抄表，請確認上期電錶',
    previous_bill_month:
      ''
  };
}


function billingResolveCurrentMeter_(
  bill,
  strict
) {
  if (!bill) {
    return '';
  }

  const value =
    billingResolveMeterCandidate_(
      [
        bill.current_meter_reading,
        bill.current_meter,
        bill.meter_reading,
        bill.meter_current,
        bill.end_meter,
        bill.ending_meter,
        bill.electric_meter,
        bill.electricity_meter,
        bill['本期電錶'],
        bill['本期電表'],
        bill['本月電錶'],
        bill['本月電表'],
        bill['本期度數'],
        bill['本月度數']
      ],
      strict
    );

  return value ===
      null
    ? ''
    : value;
}


function billingResolveMeterCandidate_(
  candidates,
  strict
) {
  const values =
    candidates || [];

  for (
    let index = 0;
    index < values.length;
    index += 1
  ) {
    const raw =
      billingText_(
        values[
          index
        ]
      );

    if (
      raw ===
      ''
    ) {
      continue;
    }

    const number =
      strict
        ? billingParseMeterReading_(values[index])
        : billingNumber_(raw);

    if (
      number !== null &&
      Number.isFinite(
        number
      ) &&
      number >= 0
    ) {
      return number;
    }
  }

  return null;
}


function billingRowUpdatedTime_(
  row
) {
  const candidates = [
    row.updated_at,
    row.created_at,
    row.due_date,
    row.bill_month
  ];

  for (
    let index = 0;
    index < candidates.length;
    index += 1
  ) {
    const date =
      billingDate_(
        candidates[index]
      );

    if (date) {
      return date.getTime();
    }
  }

  return 0;
}


function billingResolveRoomContractForMonth_(
  contracts,
  roomId,
  monthStart,
  monthEnd
) {
  return (
    contracts || []
  )
    .filter(
      function (contract) {
        return (
          billingText_(
            contract.room_id
          ) ===
            roomId &&
          billingContractOverlapsMonth_(
            contract,
            monthStart,
            monthEnd
          )
        );
      }
    )
    .sort(
      function (a, b) {
        return (
          billingContractPriority_(
            b
          ) -
          billingContractPriority_(
            a
          )
        );
      }
    )[0] ||
    null;
}


// Read-only identity continuity after rooms and contracts pass scope authorization.
function billingAttachAuthorizedLegacyTenants_(ss, rooms, contracts, tenantMap) {
  const sheet = ss.getSheetByName(V2_BILLING_SHEETS_.tenants);
  const rows = sheet ? workspaceGetObjectsWithRow_(sheet) : [];
  rooms.forEach(function (room) {
    const tenantId = billingText_(room.current_tenant_id);
    if (!tenantId || tenantMap[tenantId]) return;
    const linked = contracts.some(function (contract) {
      return billingText_(contract.room_id) === billingText_(room.room_id) &&
        billingText_(contract.tenant_id) === tenantId &&
        (!room.current_contract_id || billingText_(contract.contract_id) === billingText_(room.current_contract_id));
    });
    if (!linked) return;
    const matches = rows.filter(function (tenant) { return billingText_(tenant.tenant_id) === tenantId; });
    if (matches.length === 1 && !billingText_(matches[0].workspace_id) && !billingText_(matches[0].landlord_id)) {
      tenantMap[tenantId] = matches[0];
    }
  });
}

function billingResolveExpiredOccupancyReviewContract_(contracts, room, tenantMap, monthEnd) {
  const tenantId = billingText_(room.current_tenant_id);
  const tenant = tenantMap[tenantId];
  if (!tenant || ['archived', 'inactive', 'disabled', 'closed'].indexOf(billingText_(tenant.account_status).toLowerCase()) >= 0) return null;
  const candidates = contracts.filter(function (contract) {
    const status = billingText_(contract.contract_status || contract.status).toLowerCase();
    const start = billingDate_(contract.start_date || contract.contract_start_date || contract.lease_start_date);
    const end = billingDate_(contract.end_date || contract.contract_end_date || contract.lease_end_date);
    return billingText_(contract.room_id) === billingText_(room.room_id) &&
      billingText_(contract.tenant_id) === tenantId &&
      (!room.current_contract_id || billingText_(room.current_contract_id) === billingText_(contract.contract_id)) &&
      // Both arrays have already passed billingGetWorkspaceRows_ authorization,
      // including the existing legacy landlord_id fallback. A blank legacy
      // contract workspace must not contradict that authorized scope.
      (!room.workspace_id || !billingText_(contract.workspace_id) ||
        billingText_(contract.workspace_id).toUpperCase() === billingText_(room.workspace_id).toUpperCase()) &&
      ['expired', 'active', 'current', 'effective', 'signed', 'approved'].indexOf(status) >= 0 &&
      billingText_(contract.checkout_status).toLowerCase() !== 'completed' && !contract.checkout_completed_at &&
      start && end && start <= end && end < monthEnd;
  });
  candidates.sort(function (a, b) {
    return billingDate_(b.end_date || b.contract_end_date || b.lease_end_date) - billingDate_(a.end_date || a.contract_end_date || a.lease_end_date);
  });
  if (!candidates.length) return null;
  // Carry the authorized room scope into the read-only meter resolver without
  // migrating or modifying the legacy signed contract row.
  return Object.assign({}, candidates[0], {
    workspace_id: candidates[0].workspace_id || room.workspace_id || tenant.workspace_id || ''
  });
}

function billingContractOverlapsMonth_(
  contract,
  monthStart,
  monthEnd
) {
  const status =
    billingText_(
      contract.contract_status ||
      contract.status ||
      contract.account_status
    ).toLowerCase();

  if (
    [
      'terminated',
      'ended',
      'expired',
      'cancelled',
      'canceled',
      'closed',
      'archived',
      'void',
      'voided',
      'deleted',
      'draft',
      'rejected'
    ].indexOf(
      status
    ) >= 0
  ) {
    return false;
  }

  const start =
    billingDate_(
      contract.start_date ||
      contract.contract_start_date ||
      contract.lease_start_date
    );

  const end =
    billingDate_(
      contract.end_date ||
      contract.contract_end_date ||
      contract.lease_end_date
    );

  if (
    !start ||
    !end
  ) {
    return [
      'active',
      'current',
      'effective',
      'signed',
      'approved',
      'upcoming',
      'pending_start'
    ].indexOf(
      status
    ) >= 0;
  }

  return (
    start.getTime() <=
      monthEnd.getTime() &&
    end.getTime() >=
      monthStart.getTime()
  );
}


function billingContractPriority_(
  contract
) {
  const start =
    billingDate_(
      contract.start_date ||
      contract.contract_start_date ||
      contract.created_at
    );

  return start
    ? start.getTime()
    : 0;
}


function billingResolvePreviousBill_(
  bills,
  roomId,
  billMonth,
  contract
) {
  return (
    bills || []
  )
    .filter(
      function (bill) {
        const month =
          billingNormalizeBillMonth_(
            bill.bill_month
          );

        return (
          billingText_(
            bill.room_id
          ) ===
            roomId &&
          month &&
          month <
            billMonth &&
          (!contract || (
            billingPreviousBillMatchesContract_(bill, contract, billMonth) &&
            billingResolveCurrentMeter_(bill, true) !== ''
          ))
        );
      }
    )
    .sort(
      function (a, b) {
        return billingNormalizeBillMonth_(
          b.bill_month
        ).localeCompare(
          billingNormalizeBillMonth_(
            a.bill_month
          )
        );
      }
    )[0] ||
    null;
}


/** A renewal also continues from bills of the leases it renews. */
function billingPreviousBillMatchesContract_(bill, contract, billMonth) {
  return billingPreviousBillMatchesOwnContract_(bill, contract, billMonth) ||
    billingPreviousBillMatchesPredecessor_(bill, contract, billMonth);
}

function billingPreviousBillMatchesPredecessor_(bill, contract, billMonth) {
  return ((contract && contract.__billing_meter_predecessors) || []).some(function (previous) {
    return billingPreviousBillMatchesOwnContract_(bill, previous, billMonth);
  });
}

/** Legacy rows without contract_id need the same tenant and a whole month within this lease. */
function billingPreviousBillMatchesOwnContract_(bill, contract, billMonth) {
  if (!bill || !contract) {
    return false;
  }
  const workspaceId = billingText_(contract.workspace_id).toUpperCase();
  const billWorkspaceId = billingText_(bill.workspace_id).toUpperCase();
  if (!workspaceId || (billWorkspaceId && billWorkspaceId !== workspaceId)) {
    return false;
  }
  if (!billWorkspaceId) {
    const landlordId = billingText_(contract.landlord_id).toUpperCase();
    if (!landlordId || billingText_(bill.landlord_id).toUpperCase() !== landlordId) {
      return false;
    }
  }
  const tenantId = billingText_(contract.tenant_id).toUpperCase();
  const roomId = billingText_(contract.room_id).toUpperCase();
  const contractId = billingText_(contract.contract_id).toUpperCase();
  const billContractId = billingText_(bill.contract_id).toUpperCase();
  if (
    !tenantId || !roomId || !contractId ||
    billingText_(bill.tenant_id).toUpperCase() !== tenantId ||
    billingText_(bill.room_id).toUpperCase() !== roomId ||
    (billContractId && billContractId !== contractId)
  ) {
    return false;
  }
  if (['cancelled', 'canceled', 'void', 'voided', 'deleted', 'archived'].indexOf(
    billingText_(bill.bill_status).toLowerCase()
  ) >= 0) {
    return false;
  }
  const month = billingNormalizeBillMonth_(bill.bill_month);
  const start = billingDate_(contract.start_date || contract.contract_start_date || contract.lease_start_date);
  const startMonth = start ? billingNormalizeBillMonth_(start) : '';
  return Boolean(
    month && month < billMonth &&
    (!startMonth || month >= startMonth) &&
    (billContractId || (
      startMonth && month + '-01' >= billingFormatDate_(start)
    ))
  );
}


// ==================================================
// Permissions and audit
// ==================================================

function billingCanGenerate_(
  access
) {
  return [
    'owner',
    'admin',
    'manager',
    'accountant'
  ].indexOf(
    billingText_(
      access.membership.role
    ).toLowerCase()
  ) >= 0;
}


function billingRequireGenerate_(
  access
) {
  if (
    billingCanGenerate_(
      access
    )
  ) {
    return {
      success:
        true
    };
  }

  return workspaceResult_(
    false,
    'PERMISSION_DENIED',
    '目前角色沒有建立或修改帳單的權限'
  );
}


function billingActor_(
  access
) {
  return {
    user_id:
      access.user.user_id ||
      '',
    membership_id:
      access.membership
        .membership_id ||
      '',
    name:
      access.user.name ||
      access.membership
        .display_name ||
      '',
    role:
      access.membership.role ||
      ''
  };
}


function billingAudit_(
  access,
  action,
  result,
  meta
) {
  try {
    if (
      typeof workspaceRecordOperationActor_ ===
      'function'
    ) {
      workspaceRecordOperationActor_(
        access,
        action,
        result,
        meta || {}
      );
    }
  } catch (error) {
    // 稽核錯誤不阻擋帳單主流程。
  }
}


// ==================================================
// Schema
// ==================================================

function billingEnsureSchema_() {
  workspaceEnsureSchema_();

  const ss =
    runtimeSpreadsheet_();

  billingEnsureSheet_(
    ss,
    V2_BILLING_SHEETS_
      .bills,
    billingBillHeaders_()
  );

  billingEnsureSheet_(
    ss,
    V2_BILLING_SHEETS_
      .tenantBillView,
    billingBillViewHeaders_()
  );

  const roomSheet =
    ss.getSheetByName(
      V2_BILLING_SHEETS_
        .rooms
    );

  [
    'latest_meter_reading',
    'latest_meter_bill_month'
  ].forEach(
    function (header) {
      workspaceEnsureHeader_(
        roomSheet,
        header
      );
    }
  );

  return true;
}


function billingRequireSchema_() {
  const ss =
    runtimeSpreadsheet_();

  const required = [
    V2_BILLING_SHEETS_
      .bills,
    V2_BILLING_SHEETS_
      .tenantBillView,
    V2_BILLING_SHEETS_
      .properties,
    V2_BILLING_SHEETS_
      .rooms,
    V2_BILLING_SHEETS_
      .contracts,
    V2_BILLING_SHEETS_
      .tenants
  ];

  const missing =
    required.filter(
      function (sheetName) {
        return (
          !ss.getSheetByName(
            sheetName
          )
        );
      }
    );

  if (
    missing.length > 0
  ) {
    throw new Error(
      '缺少必要資料表：' +
      missing.join(
        '、'
      ) +
      '。請先執行 testEnsureBillingSchema()。'
    );
  }

  return true;
}


function billingEnsureSheet_(
  ss,
  sheetName,
  headers
) {
  let sheet =
    ss.getSheetByName(
      sheetName
    );

  if (!sheet) {
    sheet =
      ss.insertSheet(
        sheetName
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

    sheet.setFrozenRows(
      1
    );

    return sheet;
  }

  const lastColumn =
    Math.max(
      sheet.getLastColumn(),
      1
    );

  const existing =
    sheet
      .getRange(
        1,
        1,
        1,
        lastColumn
      )
      .getValues()[0]
      .map(
        billingText_
      );

  const missing =
    headers.filter(
      function (header) {
        return (
          existing.indexOf(
            header
          ) === -1
        );
      }
    );

  if (
    missing.length > 0
  ) {
    sheet
      .getRange(
        1,
        sheet.getLastColumn() + 1,
        1,
        missing.length
      )
      .setValues([
        missing
      ]);
  }

  return sheet;
}


function billingBillHeaders_() {
  return [
    'bill_id',
    'workspace_id',
    'landlord_id',
    'landlord_line_user_id',
    'tenant_id',
    'tenant_user_id',
    'tenant_line_user_id',
    'tenant_name',
    'contract_id',
    'property_id',
    'property_name',
    'room_id',
    'room_name',
    'bill_month',
    'due_date',
    'rent_amount',
    'management_fee',
    'previous_meter',
    'current_meter_reading',
    'electricity_usage',
    'electricity_fee_rate',
    'equipment_fee_rate',
    'equipment_fee_rate_summer',
    'equipment_fee_rate_regular',
    'equipment_fee_season',
    'electricity_amount',
    'equipment_amount',
    'other_amount',
    'discount_amount',
    'subtotal_amount',
    'total_amount',
    'bill_status',
    'payment_status',
    'sent_status',
    'paid_at',
    'payment_id',
    'created_by_user_id',
    'created_by_membership_id',
    'updated_by_user_id',
    'updated_by_membership_id',
    'created_at',
    'updated_at',
    'note',
    'tenant_visible_note',
    'cancelled_at',
    'cancelled_by_user_id',
    'cancelled_by_membership_id',
    'cancelled_by_name',
    'cancellation_reason'
  ];
}


function billingBillViewHeaders_() {
  return [
    'line_user_id',
    'user_id'
  ].concat(
    billingBillHeaders_()
  );
}


function billingSetValues_(
  sheet,
  rowNumber,
  values
) {
  if (!sheet) {
    return;
  }

  Object.keys(
    values || {}
  ).forEach(
    function (header) {
      workspaceSetFirstExistingOrCreate_(
        sheet,
        rowNumber,
        [
          header
        ],
        header,
        values[header]
      );
    }
  );
}


// ==================================================
// Formatting
// ==================================================

function billingParseItemsJson_(
  value
) {
  if (
    Array.isArray(
      value
    )
  ) {
    return value;
  }

  const text =
    billingText_(
      value
    );

  if (!text) {
    return [];
  }

  const parsed =
    JSON.parse(
      text
    );

  if (
    !Array.isArray(
      parsed
    )
  ) {
    throw new Error(
      'items_json 必須是陣列'
    );
  }

  return parsed;
}


function billingNormalizeBillMonth_(
  value
) {
  const serialDate =
    billingSheetSerialDate_(
      value
    );

  if (serialDate) {
    return Utilities.formatDate(
      serialDate,
      'Asia/Taipei',
      'yyyy-MM'
    );
  }

  if (
    value instanceof Date &&
    !Number.isNaN(
      value.getTime()
    )
  ) {
    return Utilities.formatDate(
      value,
      'Asia/Taipei',
      'yyyy-MM'
    );
  }

  const text =
    billingText_(
      value
    );

  const compactMatch =
    text.match(
      /^(\d{4})(\d{2})$/
    );

  if (compactMatch) {
    const compactMonth =
      Number(
        compactMatch[2]
      );

    if (
      compactMonth >= 1 &&
      compactMonth <= 12
    ) {
      return (
        compactMatch[1] +
        '-' +
        compactMatch[2]
      );
    }
  }

  const chineseMatch =
    text.match(
      /^(\d{4})\s*年\s*(\d{1,2})\s*月/
    );

  const match =
    chineseMatch ||
    text.match(
      /^(\d{4})[-\/](\d{1,2})/
    );

  if (!match) {
    return '';
  }

  const month =
    Number(
      match[2]
    );

  if (
    month < 1 ||
    month > 12
  ) {
    return '';
  }

  return (
    match[1] +
    '-' +
    String(
      month
    ).padStart(
      2,
      '0'
    )
  );
}


function billingMonthStart_(
  billMonth
) {
  const parts =
    billingNormalizeBillMonth_(
      billMonth
    ).split(
      '-'
    );

  return new Date(
    Number(
      parts[0]
    ),
    Number(
      parts[1]
    ) - 1,
    1
  );
}


function billingMonthEnd_(
  billMonth
) {
  const start =
    billingMonthStart_(
      billMonth
    );

  return new Date(
    start.getFullYear(),
    start.getMonth() + 1,
    0
  );
}


function billingIsSummerMonth_(
  billMonth,
  settingsOrMonths
) {
  if (
    typeof settingsIntegrationIsSummerMonth_ ===
    'function'
  ) {
    return settingsIntegrationIsSummerMonth_(
      billMonth,
      settingsOrMonths
    );
  }

  const month =
    Number(
      billingNormalizeBillMonth_(
        billMonth
      ).split(
        '-'
      )[1]
    );

  const months = Array.isArray(settingsOrMonths)
    ? settingsOrMonths
    : settingsOrMonths && Array.isArray(settingsOrMonths.summer_months)
      ? settingsOrMonths.summer_months
      : [6, 7, 8, 9];
  return months.map(Number).indexOf(month) >= 0;
}


function billingSummerMonthsLabel_(
  settingsOrMonths
) {
  if (
    typeof settingsIntegrationSummerMonthsLabel_ ===
    'function'
  ) {
    return settingsIntegrationSummerMonthsLabel_(
      settingsOrMonths
    );
  }

  return '6–9 月';
}


function billingResolvePaymentDay_(
  room,
  contract,
  billingSettings
) {
  const candidates = [
    room.payment_day,
    room.monthly_payment_day,
    room.rent_due_day,
    room.due_day,
    contract.payment_day,
    contract.monthly_payment_day,
    contract.rent_due_day,
    contract.due_day
  ];

  for (
    let index = 0;
    index < candidates.length;
    index += 1
  ) {
    const day =
      Math.round(
        billingNumber_(
          candidates[index]
        )
      );

    if (
      day >= 1 &&
      day <= 28
    ) {
      return day;
    }
  }

  const defaultDay =
    Math.round(
      billingNumber_(
        billingSettings &&
        billingSettings
          .default_payment_day
      )
    );

  return (
    defaultDay >=
      1 &&
    defaultDay <=
      28
  )
    ? defaultDay
    : 10;
}



function billingDefaultDueDate_(
  billMonth,
  day
) {
  return (
    billingNormalizeBillMonth_(
      billMonth
    ) +
    '-' +
    String(
      day || 10
    ).padStart(
      2,
      '0'
    )
  );
}


function billingResolvePositiveNumber_(
  candidates,
  fallback
) {
  for (
    let index = 0;
    index <
      candidates.length;
    index += 1
  ) {
    const value =
      billingNumber_(
        candidates[index]
      );

    if (value > 0) {
      return value;
    }
  }

  return billingNumber_(
    fallback
  );
}


function billingResolveNonNegativeNumber_(
  candidates,
  fallback
) {
  for (
    let index = 0;
    index <
      candidates.length;
    index += 1
  ) {
    if (
      billingText_(
        candidates[index]
      ) !== ''
    ) {
      return Math.max(
        0,
        billingNumber_(
          candidates[index]
        )
      );
    }
  }

  return Math.max(
    0,
    billingNumber_(
      fallback
    )
  );
}


function billingNormalizePaymentStatus_(
  value
) {
  const status =
    billingText_(
      value
    ).toLowerCase();

  if (
    [
      'paid',
      'settled',
      'confirmed',
      'complete',
      'completed'
    ].indexOf(
      status
    ) >= 0
  ) {
    return 'paid';
  }

  return 'unpaid';
}


function billingIsPaidStatus_(
  value
) {
  return (
    billingNormalizePaymentStatus_(
      value
    ) ===
    'paid'
  );
}


function billingCompareText_(
  a,
  b
) {
  return billingText_(
    a
  ).localeCompare(
    billingText_(
      b
    ),
    'zh-Hant',
    {
      numeric:
        true,
      sensitivity:
        'base'
    }
  );
}


function billingSheetSerialDate_(
  value
) {
  if (
    typeof value !==
      'number' ||
    !Number.isFinite(
      value
    ) ||
    value < 20000 ||
    value > 100000
  ) {
    return null;
  }

  const base =
    new Date(
      1899,
      11,
      30
    );

  const wholeDays =
    Math.floor(
      value
    );

  const milliseconds =
    Math.round(
      (
        value -
        wholeDays
      ) *
      86400000
    );

  const date =
    new Date(
      base.getTime() +
      wholeDays *
      86400000 +
      milliseconds
    );

  return Number.isNaN(
    date.getTime()
  )
    ? null
    : date;
}


function billingDate_(
  value
) {
  if (!value) {
    return null;
  }

  const serialDate =
    billingSheetSerialDate_(
      value
    );

  if (serialDate) {
    serialDate.setHours(
      0,
      0,
      0,
      0
    );

    return serialDate;
  }

  if (
    value instanceof Date &&
    !Number.isNaN(
      value.getTime()
    )
  ) {
    const date =
      new Date(
        value.getTime()
      );

    date.setHours(
      0,
      0,
      0,
      0
    );

    return date;
  }

  const text =
    billingText_(
      value
    );

  if (
    /^\d{4}-\d{2}-\d{2}$/.test(
      text
    )
  ) {
    const parts =
      text.split(
        '-'
      );

    const date =
      new Date(
        Number(
          parts[0]
        ),
        Number(
          parts[1]
        ) - 1,
        Number(
          parts[2]
        )
      );

    date.setHours(
      0,
      0,
      0,
      0
    );

    return Number.isNaN(
      date.getTime()
    )
      ? null
      : date;
  }

  const date =
    new Date(
      value
    );

  if (
    Number.isNaN(
      date.getTime()
    )
  ) {
    return null;
  }

  date.setHours(
    0,
    0,
    0,
    0
  );

  return date;
}


function billingFormatDate_(
  value
) {
  const date =
    billingDate_(
      value
    );

  return date
    ? Utilities.formatDate(
        date,
        'Asia/Taipei',
        'yyyy-MM-dd'
      )
    : '';
}


function billingText_(
  value
) {
  return value ===
      undefined ||
    value ===
      null
    ? ''
    : String(
        value
      ).trim();
}


function billingNumber_(
  value
) {
  const number =
    Number(
      billingText_(
        value
      ).replace(
        /,/g,
        ''
      )
    );

  return Number.isFinite(
    number
  )
    ? number
    : 0;
}


// ==================================================
// Tests
// ==================================================

function testEnsureBillingSchema() {
  billingEnsureSchema_();

  const ss =
    runtimeSpreadsheet_();

  const result = {
    success:
      true,
    bills_columns:
      ss.getSheetByName(
        V2_BILLING_SHEETS_
          .bills
      ).getLastColumn(),
    tenant_bill_view_columns:
      ss.getSheetByName(
        V2_BILLING_SHEETS_
          .tenantBillView
      ).getLastColumn()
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


function diagnoseBillingPreviousMetersByLineUid_(
  lineUserId,
  billMonth
) {
  billingRequireSchema_();

  const access =
    workspaceLandlordResolveAccess_(
      lineUserId,
      {
        require_onboarding:
          false
      }
    );

  if (!access.success) {
    return access;
  }

  billMonth =
    billingNormalizeBillMonth_(
      billMonth
    ) ||
    Utilities.formatDate(
      new Date(),
      'Asia/Taipei',
      'yyyy-MM'
    );

  const ss =
    runtimeSpreadsheet_();

  const formalBills =
    billingGetWorkspaceRows_(
      ss.getSheetByName(
        V2_BILLING_SHEETS_
          .bills
      ),
      access
    );

  const viewBills =
    billingGetWorkspaceRows_(
      ss.getSheetByName(
        V2_BILLING_SHEETS_
          .tenantBillView
      ),
      access
    );

  const referenceBills =
    billingMergeReferenceBills_(
      formalBills,
      viewBills
    );

  const rooms =
    billingGetWorkspaceRoomRows_(
      ss,
      access,
      {}
    );

  const rows =
    rooms.map(
      function (room) {
        const roomId =
          billingText_(
            room.room_id
          );

        const existingBill =
          formalBills.find(
            function (bill) {
              return (
                billingText_(
                  bill.room_id
                ) ===
                  roomId &&
                billingNormalizeBillMonth_(
                  bill.bill_month
                ) ===
                  billMonth
              );
            }
          ) ||
          null;

        const previousBill =
          billingResolvePreviousBill_(
            referenceBills,
            roomId,
            billMonth
          );

        const resolution =
          billingResolvePreviousMeter_(
            room,
            existingBill,
            previousBill,
            billMonth
          );

        return {
          room_id:
            roomId,
          room_name:
            billingText_(
              room.room_name
            ),
          bill_month:
            billMonth,
          existing_bill_id:
            existingBill
              ? existingBill.bill_id || ''
              : '',
          existing_previous_meter:
            existingBill
              ? existingBill.previous_meter
              : '',
          existing_current_meter:
            existingBill
              ? billingResolveCurrentMeter_(
                  existingBill
                )
              : '',
          previous_bill_id:
            previousBill
              ? previousBill.bill_id || ''
              : '',
          previous_bill_month:
            previousBill
              ? billingNormalizeBillMonth_(
                  previousBill.bill_month
                )
              : '',
          previous_bill_current_meter:
            previousBill
              ? billingResolveCurrentMeter_(
                  previousBill
                )
              : '',
          resolved_previous_meter:
            resolution.value,
          source:
            resolution.source,
          source_label:
            resolution.label
        };
      }
    );

  const result = {
    success:
      true,
    bill_month:
      billMonth,
    formal_bill_count:
      formalBills.length,
    view_bill_count:
      viewBills.length,
    reference_bill_count:
      referenceBills.length,
    rooms:
      rows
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


/**
 * 回填既有 V2_bills 的上期電錶，並重新計算用電衍生金額。
 *
 * 注意：
 * - 不改變租金、管理費、其他費用、折扣與付款狀態。
 * - 會更新 previous_meter、electricity_usage、電費、耗損費與總額。
 * - 適合修復因 previous_meter=0 造成的異常高額帳單。
 */
function repairBillingPreviousMetersByLineUid_(
  lineUserId
) {
  billingEnsureSchema_();

  const access =
    workspaceLandlordResolveAccess_(
      lineUserId,
      {
        require_onboarding:
          false
      }
    );

  if (!access.success) {
    return access;
  }

  const ss =
    runtimeSpreadsheet_();

  const billSheet =
    ss.getSheetByName(
      V2_BILLING_SHEETS_
        .bills
    );

  const tenantBillSheet =
    ss.getSheetByName(
      V2_BILLING_SHEETS_
        .tenantBillView
    );

  const formalBills =
    billingGetWorkspaceRows_(
      billSheet,
      access
    );

  const viewBills =
    billingGetWorkspaceRows_(
      tenantBillSheet,
      access
    );

  const referenceBills =
    billingMergeReferenceBills_(
      formalBills,
      viewBills
    );

  const repaired = [];
  const skipped = [];

  formalBills.forEach(
    function (bill) {
      const roomId =
        billingText_(
          bill.room_id
        );

      const billMonth =
        billingNormalizeBillMonth_(
          bill.bill_month
        );

      if (
        !roomId ||
        !billMonth
      ) {
        return;
      }

      const currentMeter =
        billingResolveCurrentMeter_(
          bill
        );

      const existingPrevious =
        billingResolveMeterCandidate_(
          [
            bill.previous_meter,
            bill.previous_meter_reading,
            bill.last_meter_reading,
            bill.prior_meter
          ]
        );

      const previousBill =
        billingResolvePreviousBill_(
          referenceBills,
          roomId,
          billMonth
        );

      const previousCurrent =
        billingResolveCurrentMeter_(
          previousBill
        );

      if (
        currentMeter ===
          '' ||
        previousCurrent ===
          '' ||
        previousCurrent ===
          null ||
        currentMeter <
          previousCurrent
      ) {
        skipped.push({
          bill_id:
            bill.bill_id || '',
          room_id:
            roomId,
          bill_month:
            billMonth,
          reason:
            '缺少可用的前期或本期電錶'
        });

        return;
      }

      if (
        existingPrevious !==
          null &&
        existingPrevious > 0 &&
        Math.abs(
          existingPrevious -
          previousCurrent
        ) <
          0.0001
      ) {
        return;
      }

      const usage =
        Math.round(
          (
            currentMeter -
            previousCurrent
          ) *
          1000
        ) /
        1000;

      const electricityRate =
        billingNumber_(
          bill.electricity_fee_rate
        );

      const equipmentRate =
        billingNumber_(
          bill.equipment_fee_rate
        );

      const electricityAmount =
        Math.round(
          usage *
          electricityRate
        );

      const equipmentAmount =
        Math.round(
          usage *
          equipmentRate
        );

      const rentAmount =
        Math.round(
          billingNumber_(
            bill.rent_amount
          )
        );

      const managementFee =
        Math.round(
          billingNumber_(
            bill.management_fee
          )
        );

      const otherAmount =
        Math.round(
          billingNumber_(
            bill.other_amount
          )
        );

      const discountAmount =
        Math.round(
          billingNumber_(
            bill.discount_amount
          )
        );

      const subtotal =
        Math.round(
          rentAmount +
          managementFee +
          electricityAmount +
          equipmentAmount +
          otherAmount
        );

      const total =
        Math.max(
          0,
          subtotal -
          discountAmount
        );

      const values = {
        previous_meter:
          previousCurrent,
        current_meter_reading:
          currentMeter,
        electricity_usage:
          usage,
        electricity_amount:
          electricityAmount,
        equipment_amount:
          equipmentAmount,
        subtotal_amount:
          subtotal,
        total_amount:
          total,
        updated_at:
          new Date()
      };

      billingSetValues_(
        billSheet,
        bill.__row_number,
        values
      );

      const viewRow =
        workspaceGetObjectsWithRow_(
          tenantBillSheet
        ).find(
          function (row) {
            return (
              (
                bill.bill_id &&
                billingText_(
                  row.bill_id
                ) ===
                  billingText_(
                    bill.bill_id
                  )
              ) ||
              (
                billingText_(
                  row.room_id
                ) ===
                  roomId &&
                billingNormalizeBillMonth_(
                  row.bill_month
                ) ===
                  billMonth
              )
            );
          }
        );

      if (viewRow) {
        billingSetValues_(
          tenantBillSheet,
          viewRow.__row_number,
          values
        );
      }

      repaired.push({
        bill_id:
          bill.bill_id || '',
        room_id:
          roomId,
        room_name:
          bill.room_name || '',
        bill_month:
          billMonth,
        previous_bill_month:
          previousBill
            ? billingNormalizeBillMonth_(
                previousBill.bill_month
              )
            : '',
        previous_meter_before:
          existingPrevious,
        previous_meter_after:
          previousCurrent,
        current_meter:
          currentMeter,
        electricity_usage:
          usage,
        total_amount:
          total
      });
    }
  );

  SpreadsheetApp.flush();

  billingRefreshWorkspaceSummaries_(
    ss,
    access
  );

  const result = {
    success:
      true,
    repaired_count:
      repaired.length,
    skipped_count:
      skipped.length,
    repaired:
      repaired,
    skipped:
      skipped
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


/**
 * 更正單一已付款帳單的抄表基準與衍生金額。
 *
 * 此函式刻意不使用批次 repair；所有辨識、付款與金額前置條件都必須
 * 在寫入前完全匹配。它只同步同一 Workspace、同一 bill_id 的房客帳單視圖。
 */
function repairPaidBillMeterCorrectionByLineUid_(
  lineUserId,
  correction
) {
  const lock =
    LockService.getScriptLock();

  let locked = false;

  try {
    correction =
      correction || {};

    const dryRun =
      correction.dry_run === true;

    if (!dryRun) {
      billingEnsureSchema_();
    }

    const access =
      workspaceLandlordResolveAccess_(
        lineUserId,
        {
          require_onboarding:
            false
        }
      );

    if (!access.success) {
      return access;
    }

    const role =
      billingText_(
        access.membership &&
        access.membership.role
      ).toLowerCase();

    if (
      [
        'owner',
        'admin'
      ].indexOf(role) < 0
    ) {
      return workspaceResult_(
        false,
        'PERMISSION_DENIED',
        '目前角色沒有更正已付款帳單的權限'
      );
    }

    const expectedBillId =
      billingText_(
        correction.expected_bill_id
      );
    const roomName =
      billingText_(
        correction.room_name
      );
    const billMonth =
      billingNormalizeBillMonth_(
        correction.bill_month
      );
    const expectedPreviousBefore =
      billingNumber_(
        correction.expected_previous_meter_before
      );
    const correctedPrevious =
      billingNumber_(
        correction.corrected_previous_meter
      );
    const expectedCurrent =
      billingNumber_(
        correction.expected_current_meter
      );
    const expectedTotal =
      Math.round(
        billingNumber_(
          correction.expected_total_amount
        )
      );
    const reason =
      billingText_(
        correction.reason
      );

    if (
      !expectedBillId ||
      !roomName ||
      !billMonth ||
      !reason ||
      expectedPreviousBefore <= 0 ||
      correctedPrevious <= 0 ||
      expectedCurrent <= correctedPrevious ||
      expectedTotal < 0
    ) {
      return workspaceResult_(
        false,
        'INVALID_PAID_BILL_CORRECTION',
        '已付款帳單更正資料不完整或不合理'
      );
    }

    lock.waitLock(
      25000
    );

    locked = true;

    const ss =
      runtimeSpreadsheet_();
    const billSheet =
      ss.getSheetByName(
        V2_BILLING_SHEETS_
          .bills
      );
    const tenantBillSheet =
      ss.getSheetByName(
        V2_BILLING_SHEETS_
          .tenantBillView
      );
    const bills =
      billingGetWorkspaceRows_(
        billSheet,
        access
      );
    const matches =
      bills.filter(
        function (bill) {
          return (
            billingText_(
              bill.bill_id
            ) ===
              expectedBillId &&
            billingText_(
              bill.room_name
            ) ===
              roomName &&
            billingNormalizeBillMonth_(
              bill.bill_month
            ) ===
              billMonth
          );
        }
      );

    if (matches.length !== 1) {
      return workspaceResult_(
        false,
        'PAID_BILL_TARGET_NOT_UNIQUE',
        '找不到唯一的已付款帳單更正目標'
      );
    }

    const bill =
      matches[0];

    if (
      !billingIsPaidStatus_(
        bill.payment_status
      )
    ) {
      return workspaceResult_(
        false,
        'PAID_BILL_NOT_PAID',
        '目標帳單不是已付款狀態，已停止更正'
      );
    }

    const currentMeter =
      billingNumber_(
        bill.current_meter_reading
      );
    const existingPrevious =
      billingNumber_(
        bill.previous_meter
      );
    const usage =
      Math.round(
        (
          expectedCurrent -
          correctedPrevious
        ) *
        1000
      ) /
      1000;
    const electricityAmount =
      Math.round(
        usage *
        billingNumber_(
          bill.electricity_fee_rate
        )
      );
    const equipmentAmount =
      Math.round(
        usage *
        billingNumber_(
          bill.equipment_fee_rate
        )
      );
    const subtotal =
      Math.round(
        billingNumber_(
          bill.rent_amount
        ) +
        billingNumber_(
          bill.management_fee
        ) +
        electricityAmount +
        equipmentAmount +
        billingNumber_(
          bill.other_amount
        )
      );
    const total =
      Math.max(
        0,
        subtotal -
        Math.round(
          billingNumber_(
            bill.discount_amount
          )
        )
      );

    if (
      currentMeter !==
      expectedCurrent
    ) {
      return workspaceResult_(
        false,
        'PAID_BILL_CURRENT_METER_MISMATCH',
        '本期電表與已核准更正值不符，已停止更正'
      );
    }

    if (
      total !==
      expectedTotal
    ) {
      return workspaceResult_(
        false,
        'PAID_BILL_TOTAL_MISMATCH',
        '重算總額與已收款金額不符，已停止更正'
      );
    }

    const viewMatches =
      workspaceGetObjectsWithRow_(
        tenantBillSheet
      ).filter(
        function (row) {
          return (
            billingText_(
              row.bill_id
            ) ===
              billingText_(
                bill.bill_id
              ) &&
            billingText_(
              row.workspace_id
            ).toUpperCase() ===
              billingText_(
                bill.workspace_id
              ).toUpperCase()
          );
        }
      );

    if (viewMatches.length !== 1) {
      return workspaceResult_(
        false,
        'PAID_BILL_VIEW_NOT_FOUND',
        '找不到唯一的房客帳單視圖資料，已停止更正'
      );
    }

    const view =
      viewMatches[0];

    const viewPaymentStatus =
      billingNormalizePaymentStatus_(
        view.payment_status
      );

    if (
      viewPaymentStatus !== 'paid' &&
      viewPaymentStatus !== 'unpaid'
    ) {
      return workspaceResult_(
        false,
        'PAID_BILL_VIEW_PAYMENT_STATUS_INVALID',
        '房客帳單視圖付款狀態不正確，已停止更正'
      );
    }

    const billAlreadyCorrect =
      existingPrevious ===
        correctedPrevious &&
      currentMeter ===
        expectedCurrent &&
      billingNumber_(
        bill.total_amount
      ) === total;

    const alreadyCorrect =
      billAlreadyCorrect &&
      billingNumber_(
        view.total_amount
      ) === total &&
      viewPaymentStatus === 'paid';

    if (alreadyCorrect) {
      return workspaceResult_(
        true,
        'PAID_BILL_METER_ALREADY_CORRECTED',
        '目標帳單已是核准的更正值，未修改任何資料'
      );
    }

    if (
      !billAlreadyCorrect &&
      existingPrevious !==
        expectedPreviousBefore
    ) {
      return workspaceResult_(
        false,
        'PAID_BILL_PREVIOUS_METER_MISMATCH',
        '上期電表與核准更正前值不符，已停止更正'
      );
    }

    if (dryRun) {
      return workspaceResult_(
        true,
        'PAID_BILL_METER_CORRECTION_READY',
        '已付款帳單更正前置條件通過，尚未修改任何資料',
        {
          room_name:
            roomName,
          bill_month:
            billMonth,
          previous_meter:
            existingPrevious,
          corrected_previous_meter:
            correctedPrevious,
          current_meter:
            currentMeter,
          recomputed_total:
            total,
          view_payment_status:
            viewPaymentStatus,
          view_payment_status_mismatch:
            viewPaymentStatus !== 'paid'
        }
      );
    }

    const now =
      new Date();
    const correctionNote =
      '[帳務更正] ' +
      reason;
    const values = {
      previous_meter:
        correctedPrevious,
      current_meter_reading:
        expectedCurrent,
      electricity_usage:
        usage,
      electricity_amount:
        electricityAmount,
      equipment_amount:
        equipmentAmount,
      subtotal_amount:
        subtotal,
      total_amount:
        total,
      payment_status:
        bill.payment_status,
      note:
        billingText_(
          bill.note
        )
          ? (
              billingText_(
                bill.note
              ) +
              '\n' +
              correctionNote
            )
          : correctionNote,
      updated_at:
        now
    };

    billingSetValues_(
      billSheet,
      bill.__row_number,
      values
    );

    billingSetValues_(
      tenantBillSheet,
      view.__row_number,
      values
    );

    SpreadsheetApp.flush();

    const result =
      workspaceResult_(
        true,
        'PAID_BILL_METER_CORRECTED',
        '已付款帳單抄表與金額已受控更正',
        {
          bill_id:
            bill.bill_id,
          room_name:
            roomName,
          bill_month:
            billMonth,
          previous_meter:
            correctedPrevious,
          current_meter:
            expectedCurrent,
          total_amount:
            total
        }
      );

    billingAudit_(
      access,
      'paid_bill_meter_corrected',
      result,
      {
        bill_id:
          bill.bill_id,
        room_name:
          roomName,
        bill_month:
          billMonth,
        previous_meter_before:
          expectedPreviousBefore,
        previous_meter_after:
          correctedPrevious,
        total_amount:
          total,
        reason:
          reason
      }
    );

    return result;

  } finally {
    if (locked) {
      lock.releaseLock();
    }
  }
}


/**
 * 唯一核准的 506 房 2026-08 已付款帳單更正入口。
 *
 * 參數刻意不開放由執行介面輸入，以免帳單、月份或已收金額被替換；真正的
 * 寫入仍完全受 repairPaidBillMeterCorrectionByLineUid_ 的付款、Workspace、
 * 唯一列、電表和重算總額前置條件保護。
 */
function repairApprovedRoom506AugustPaidBill_() {
  return repairPaidBillMeterCorrectionByLineUid_(
    getRequiredScriptProperty_(
      'TEST_LANDLORD_LINE_UID'
    ),
    {
      expected_bill_id:
        'B0000016',
      room_name:
        '506',
      bill_month:
        '2026-08',
      expected_previous_meter_before:
        23310.8,
      corrected_previous_meter:
        24815.5,
      expected_current_meter:
        24853.3,
      expected_total_amount:
        7745,
      reason:
        '506 房 2026-08 已付款帳單上期電表基準更正'
    }
  );
}


function testRepairApprovedRoom506AugustPaidBill() {
  return repairApprovedRoom506AugustPaidBill_();
}


/**
 * Read-only executable preflight for the one approved 506 correction.  Logger
 * output is intentional: the Apps Script editor otherwise hides a successful
 * function return and obscures the fail-closed reason.
 */
function preflightApprovedRoom506AugustPaidBillCorrection_() {
  return repairPaidBillMeterCorrectionByLineUid_(
    getRequiredScriptProperty_(
      'TEST_LANDLORD_LINE_UID'
    ),
    {
      expected_bill_id:
        'B0000016',
      room_name:
        '506',
      bill_month:
        '2026-08',
      expected_previous_meter_before:
        23310.8,
      corrected_previous_meter:
        24815.5,
      expected_current_meter:
        24853.3,
      expected_total_amount:
        7745,
      dry_run:
        true,
      reason:
        '506 房 2026-08 已付款帳單上期電表基準更正'
    }
  );
}


function testPreflightApprovedRoom506AugustPaidBillCorrection() {
  const result =
    preflightApprovedRoom506AugustPaidBillCorrection_();

  Logger.log(
    JSON.stringify(
      result
    )
  );

  return result;
}


function testDiagnoseBillingPreviousMeters() {
  return diagnoseBillingPreviousMetersByLineUid_(
    getRequiredScriptProperty_('TEST_LANDLORD_LINE_UID'),
    Utilities.formatDate(
      new Date(),
      'Asia/Taipei',
      'yyyy-MM'
    )
  );
}


function testRepairBillingPreviousMeters() {
  return repairBillingPreviousMetersByLineUid_(
    getRequiredScriptProperty_('TEST_LANDLORD_LINE_UID')
  );
}


function testLandlordBillingInit() {
  const result =
    getLandlordBillingInitByLineUid_(
      getRequiredScriptProperty_('TEST_LANDLORD_LINE_UID'),
      Utilities.formatDate(
        new Date(),
        'Asia/Taipei',
        'yyyy-MM'
      ),
      ''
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
