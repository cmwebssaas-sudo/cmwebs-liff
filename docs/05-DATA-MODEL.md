# Google Sheets 資料模型

## 2026-10-10 唯一金額自動銷帳

`CMWEBS_BANK_EMAIL_INTAKE_CONFIG.auto_settle_unique_amount=true` 時，郵局通知先以
Workspace 內未繳帳單的金額配對。只有單一金額候選才自動建立付款回報並交由既有
正式銷帳服務處理；同額候選會先用已保存的銀行＋轉出末五碼歷史關聯縮小範圍，
仍不唯一就保留人工確認。末五碼可隨月份變動，僅作同額時的輔助證據；沒有末五碼
時仍可依唯一金額自動銷帳。自動路徑具交易鎖與既有付款服務的冪等／讀回保護。

## 2026-10-09 入帳通知附加表（本機候選，尚未 migration）

`V2_bank_email_receipts`：receipt_id、workspace_id、payment_account_id、
notification_number、gmail_message_id、received_at、payment_at、amount、payer_bank、
payer_last5、source_kind、status、match_bill_id、match_reason、report_id、payment_id、
confirmed_by、confirmed_at、notification_id、notification_status、created_at、updated_at。
status 為 pending／unmatched／settled／other；notification_status 為技術投遞狀態。

`V2_bank_payer_links`：link_id、workspace_id、payment_account_id、payer_bank、
payer_last5、tenant_id、contract_id、status、confirmed_by、confirmed_at。
末五碼按文字儲存，只在已確認付款後建立關聯。銀行＋末五碼不作全域唯一身份。
關聯辨識的是房客（`tenant_id`），不是單一租約：續約（不論是否已簽）換了新的
`contract_id`，同一付款帳戶仍可自動配對同房客、金額相同且唯一的帳單；`contract_id`
只記錄當時確認的租約。對到兩位以上房客或兩張同額帳單時仍不自動配對。

由顯式 runBankEmailReceiptMigration 增補表／欄位；不自動變更原帳單。
BPR付款回報沿用原V2_payment_reports與V2_payments，不刪legacy欄位。
銀行設定與信箱對應僅存Script Properties，不保存原信或完整付款人帳號。
詳細規則見 [BANK-EMAIL-RECEIPTS.md](BANK-EMAIL-RECEIPTS.md)。

## 入住初始電表（2026-10-01 修復）

- 唯一入住計費基準：`V2_tenant_checkins.first_meter_reading`，完整關聯為
  `workspace_id + contract_id + tenant_id + room_id`。零是有效實測讀數，空白不是零。
- 紙本補登直接保存此基準；既有租約可只補缺失值。原 checkin 狀態／鑰匙／歡迎訊息
  不變，新基準列只標為 `pending`，不能聲稱完成報到；既有初始值不得由此入口覆寫。
- 電表照片使用既有文件表的新增枚舉值 `document_type=checkin_initial_meter`，
  與紙本、身分證、自拍照一樣採私有 Drive 存放及 Workspace／租約／房客範圍驗證。
- 不新增欄位／工作表，不批次補值或讀取業務列；2026-10-01 已唯讀確認正式
  `V2_tenant_checkins!A1:AF1` 的 32 欄及 `V2_contract_documents!A1:Z1` 的 19 個非空欄名。
- 新帳單無可靠前期／入住基準時阻止電費計算；已出帳不回算，已繳帳單快照保持不變。

## 身份、Workspace 與權限

| Sheet | 用途 |
|---|---|
| `V2_users` | LINE 使用者、個人資料與帳號狀態 |
| `V2_landlords` | 房東相容資料、principal landlord 與 Workspace 關聯 |
| `V2_workspaces` | 多租戶管理團隊 |
| `V2_workspace_members` | 成員、角色與權限 |
| `V2_workspace_invitations` | 團隊邀請 |
| `V2_member_scopes` | 成員的物件／房間可見範圍，尚未完整產品化 |
| `V2_property_owners` | 物件法律或收益所有權關係 |
| `V2_workspace_settings` | 帳務、通知、時區與幣別預設 |
| `V2_workspace_payment_accounts` | Workspace 收款帳號 |
| `V2_payment_accounts` | 舊版／相容付款帳號，需在整併時確認去留 |

`V2_workspace_payment_accounts.bank_account` is a text field. Writers must set
the sheet cell number format to `@` before writing and must not coerce the
value through a numeric type, so account numbers such as `001234567890` retain
all leading zeros. Existing rows whose zeros were previously stripped cannot be
reconstructed from the stored numeric value; the landlord must re-enter the
complete account number once after the repair is released.

The following additive, private-cover metadata belongs to the same Workspace
payment-account row:

| Column | Meaning |
| --- | --- |
| `bank_account_cover_file_id` | Private Drive file ID; server-only, never returned to tenants |
| `bank_account_cover_file_name` | Display-safe original filename |
| `bank_account_cover_mime_type` | Validated `image/jpeg` or `image/png` |
| `bank_account_cover_byte_size` | Validated byte size, maximum 2 MB |
| `bank_account_cover_sha256` | Integrity hash of the uploaded bytes |
| `bank_account_cover_updated_at` | Last successful cover metadata update |

## 房源、房客與租約

| Sheet | 用途 |
|---|---|
| `V2_properties` | 物件 |
| `V2_rooms` | 房間、租金、管理費、電費、押金與繳款日 |
| `V2_tenants` | 房客 |
| `V2_contracts` | 租約 |
| `V2_contract_requests` | 續約、提前終止與其他合約申請 |
| `V2_contract_documents` | 房東上傳與管理合約、身分證件與自拍照 |
| `V2_tenant_checkins` | 入住報到、鑰匙與入住電表 |
| `V2_tenant_messages` | 房客訊息與報修基礎資料 |

### `V2_contracts` 補充約定版本邊界

新租約及續約建立時，房東可選填最多 500 字的補充條件。新條件只在
`terms_snapshot_json.cmwebs_contract_conditions_v1` 保存 `{contract_id,text}`；
房客預覽與簽署版只在其中 `contract_id` 等於本租約 ID 時顯示。既有
`V2_contracts.note` 仍可供房東管理，但歷史 `note`／`landlord_note` 不自動成為
新租約條款，也不帶入續約輸入框。舊約條件即使被複製到新版本的快照，
其 ID 不同亦不會顯示；要沿用須由房東在新版本重新輸入。空白不追加條款，
已簽版本不回寫。

固定範本有 `{{備註}}` 時取代該位置；否則須能在簽名區之前定位插入點。
若本次有新條件但無法定位，建立流程拒絕保存該待簽合約，簽署文件流程
亦不留存失敗副本。本次不新增正式 Sheet 欄位；正式環境中
`contract_content` 等欄位的缺口另依 Gate 0 程序處理，不以此改動代替遷移。

### `V2_contracts` initial rent payment snapshot

The simplified new-contract and paper-backfill flows may explicitly record that
the landlord collected the first contract month's rent at signing. This is an
explicit user choice and is never inferred from dates:

| Header | Meaning |
|---|---|
| `initial_rent_paid_month` | `YYYY-MM` month whose first-month fixed charges were collected at signing |
| `initial_rent_paid_amount` | Rounded rent plus management-fee amount collected at signing; the two-month deposit is excluded |

Both headers are additive and must be appended without reordering or replacing
existing columns. For the matching first bill, the canonical billing flow copies
the amount into the existing `discount_amount` snapshot and writes a
tenant-visible explanation. The two-month deposit, utility, equipment, and
other charges remain separately payable. A fully credited zero-total bill is
stored as paid.
The landlord tenant-detail document query also follows append-only contract
links, so documents stored against a prior contract remain visible to the
current tenant without rewriting document rows.

## 帳務與付款

| Sheet | 用途 |
|---|---|
| `V2_bills` | 帳單與抄表 |
| `V2_payments` | 付款／結清資料 |
| `V2_payment_reports` | 房客付款回報 |
| `V2_payment_reminder_logs` | 催繳階段、成功、失敗與人工處理 |
| `V2_bill...` | 其他帳單通知欄位可能直接擴充在既有表，需由 Schema 匯出確認 |

### `V2_bills` tenant-visible adjustment explanation

`tenant_visible_note` is an additive, tenant-safe explanation for a discount or
other bill adjustment. It is copied to `V2_tenant_bill_view` by the canonical
bill synchronization flow. `note` remains a landlord-only internal note and
must not be returned by the tenant-bills API or rendered in tenant UI.

## 公告與通知

| Sheet | 用途 |
|---|---|
| `V2_announcements` | 公告主資料 |
| `V2_announcement_recipients` | 每位房客送達狀態 |
| `V2_workspace_notifications` | 團隊通知事件 |
| `V2_workspace_notification_deliveries` | 每位成員 LINE 送達與已讀 |
| `V2_line_message_logs` | LINE 發送紀錄 |
| `V2_liff_access_logs` | LIFF 存取紀錄 |

## 稽核與同步

| Sheet | 用途 |
|---|---|
| `V2_workspace_activity_logs` | Workspace 活動 |
| `V2_workspace_operation_audit` | 寫入操作與結果稽核 |
| `V2_sync_logs` | 資料同步 |
| `V2_tenant_binding_logs` | 房客綁定紀錄 |

## 查詢 View

| Sheet | 用途 |
|---|---|
| `V2_tenant_home_view` | 房客首頁聚合 |
| `V2_tenant_bill_view` | 房客帳單聚合 |
| `V2_landlord_home_view` | 舊／相容房東首頁 |
| `V2_landlord_arrears_view` | 欠款聚合 |
| `V2_landlord_tenant_list_view` | 房客清單聚合 |

## V2.1 landlord Email OTP contract headers

This local candidate implements the Email OTP schema contract through
`workspaceEnsureSchema_()`. The migration remains append-only and idempotent:
it may add missing headers or sheets, but it must not reorder headers, delete
existing columns, duplicate existing headers, or overwrite existing data rows.

### `V2_users` appended headers

Append these exact headers after the current `V2_users` schema without changing
existing order:

```text
email_verified_at
email_login_enabled
```

### `V2_landlord_email_login_challenges`

Create this sheet only when it does not exist, with these exact headers:

```text
challenge_id
user_id
email_hash
code_hash
issued_at
expires_at
attempt_count
last_attempt_at
consumed_at
status
request_id
```

- Stores only hashed Email and hashed OTP code.
- Does not persist the raw Email verification code.
- Supports expiry, consumed-at replay protection, the sixth failed attempt
  lockout, and the 60-second resend throttle.
- Uses HMAC-SHA256 with the required Apps Script Property
  `CMWEBS_EMAIL_LOGIN_HASH_SECRET`; only the property name is documented.

### `V2_landlord_email_sessions`

Create this sheet only when it does not exist, with these exact headers:

```text
session_id
session_token_hash
user_id
workspace_id
role
issued_at
expires_at
last_seen_at
revoked_at
status
request_id
```

- Stores only the hashed opaque session token.
- Does not persist a raw session token.
- Binds each session to the server-resolved `user_id`, `workspace_id`, and
  `role`, then re-validates those records on status, protected use, expiry, and
  revoke.
- Uses HMAC-SHA256 with the same required Apps Script Property
  `CMWEBS_EMAIL_LOGIN_HASH_SECRET`.

### `V2_email_login_timing`

Diagnostic sheet created by the first Email login request when it does not
exist, with these headers:

```text
logged_at
flow
code
total_ms
request_ms
steps
```

- One row per Email login request (`login_request`) and code check
  (`login_verify`): the result code, the milliseconds inside the login
  function, the milliseconds since the web request started, and each step.
- Holds no Email, code, challenge id, user id or session token.
- Keeps the newest 300 rows; older rows are removed once it passes 400.
- A failed write never fails the login.

### Evidence boundary

- Local tests and static validators can prove the additive schema contract,
  hashing boundary, and idempotent migration behavior only in the candidate.
- Production Script Property presence, real Email delivery, first authenticated
  LINE landlord Email verification, authenticated desktop operation, and
  browser/real-device UAT are `HUMAN_REQUIRED` / `UNVERIFIED` until explicitly
  verified in the authorized release workflow.

### Legacy contract document visibility

- `V2_contracts.legacy_signed_pdf_url` is preferred over
  `legacy_signed_document_url` as the legacy contract document link; identity
  front／back links use `legacy_identity_front_url` and
  `legacy_identity_back_url`.
- The landlord tenant-detail document response merges these links with private
  `V2_contract_documents` rows across the tenant's append-only contract
  lineage. Only HTTPS links are exposed, and legacy links are read-only;
  uploading a replacement still creates a private document row.

### Existing bill initial-rent correction

- `landlord_bill_apply_initial_rent_credit` reuses the existing
  `V2_bills.discount_amount`, `subtotal_amount`, `total_amount`,
  `payment_status`, and `tenant_visible_note` fields; no new billing column is
  required.
- The action is an explicit landlord correction for an unpaid bill. It credits
  at most that bill's first-month fixed charges (rent plus management fee),
  leaves the two-month deposit, metered, and other charges intact, and
  synchronizes the same snapshot to `V2_tenant_bill_view`.

### `V2_checkout_settlements` 退房結算快照

退房結算仍採 append-only 快照。既有完整電表結算保留原規則；房東也可在
退房頁選擇 `settlement_mode=manual` 快速結案。快速結案不要求電表讀數或照片，
並以房東輸入的兩個最終金額為準：

| Header | Meaning |
|---|---|
| `settlement_mode` | `metered` 或 `manual`；缺省既有資料視為 `metered` |
| `manual_receivable_amount` | 快速結案時房東確認的最終手動應收金額 |
| `manual_refund_amount` | 快速結案時房東確認的實際退款金額；不得超過押金快照 |
| `deposit_deduction_note` | 押金扣除說明；押金扣除大於 0 時必填 |

快速結案會同步寫入既有 `subtotal_amount`、`tenant_balance_due` 與
`deposit_refund_amount`，分別等於手動應收金額與實際退款金額（押金扣除欄位仍
保留為稽核說明）。上述欄位均以 migration 方式追加，不重排或刪除既有欄位。

快速結案完成也會以同一 Workspace、房客、房間與合約範圍查找 `V2_bills` 的未繳帳單，
將其 `payment_status` 更新為既有正式銷帳使用的 `paid`，讓帳務頁與 Workspace 摘要反映退款時已結清。
原帳單金額、帳單列與 `V2_checkout_settlements` 快照保留；不建立沒有實際付款對應的
`V2_payments` 紀錄。完整電表結算不套用這個快速結案同步規則。

## 主鍵原則

- `workspace_id`：多租戶邊界
- `user_id`：系統使用者
- `landlord_id`：舊版房東及相容關聯
- `property_id`、`room_id`、`tenant_id`
- `contract_id`、`bill_id`、`report_id`
- `notification_id`、`delivery_id`
- `announcement_id`、`recipient_id`
- `challenge_id`、`session_id`：Email OTP contract identifiers

## Schema 風險

1. 多數模組會自動補欄位，正式 Schema 可能與候選檔案不同。
2. Google Sheets 曾接近 1,000 萬儲存格上限。
3. 新建工作表前已有容量壓縮函式，但不是長期資料庫方案。
4. Production consolidation 必須輸出每張表的 header、row count、column count、max rows 與 max columns。

## V2 repair-ticket privacy contract

`V2_repair_tickets` is an append-only room-scoped repair-ticket projection. It
keeps `source_message_id` as the preserved `V2_tenant_messages.message_id` link
and keeps the creation-time tenant/lease references for landlord-authorized
history. The original `V2_tenant_messages` record is neither overwritten nor
deleted; changing occupants never rewrites those values.

### `V2_repair_tickets` headers

```text
workspace_id
repair_ticket_id
source_message_id
property_id
room_id
room_name_snapshot
tenant_id_snapshot
lease_id_snapshot
tenant_name_snapshot
category
title
description
priority
status
responsibility_party
estimated_cost
actual_cost
created_at
closed_at
```

### `V2_repair_tickets` statuses

| Status | Meaning |
| --- | --- |
| open | 待處理 |
| in_progress | 處理中 |
| awaiting_confirmation | 待確認 |
| completed | 已完成 |
| closed | 已關閉 |

### `V2_repair_events` headers

```text
workspace_id
repair_ticket_id
event_id
event_type
from_status
to_status
actor_type
actor_id
internal_note
public_note
created_at
```

### `tenant_repair_allowed_fields`

```text
repair_ticket_id
property_id
room_id
room_name_snapshot
category
title
description
priority
status
created_at
closed_at
public_note
```

Tenant reads are server-filtered by the verified `workspace_id`, `tenant_id`,
and `room_id` before serialization. Tenant projections never include tenant
identity snapshots, LINE IDs, email addresses, phone numbers, internal notes,
original message payloads, attachment IDs or other attachment identifiers,
attachment filenames, private attachment metadata, or permanent download URLs.

### Legacy repair-message backfill runbook

`repairTicketBackfillLegacyMessages_({ mode, limit })` is a private operator
helper in `V2_REPAIR_TICKETS.js`, not a public HTTP action. `mode` must be
exactly `preview` or `apply`; it must never be selected from a web request or a
query parameter.

1. In the authorized Apps Script operator context, run
   `repairTicketBackfillLegacyMessages_({ mode: 'preview', limit: 1000 })`.
   Confirm `writes: 0`. The preview scans only
   `V2_tenant_messages.message_category === 'repair'` and returns candidate
   source IDs, unresolved source IDs, `missing_room_count`, and any
   `link_reconciliation_source_message_ids` or
   `duplicate_source_message_ids` without adding sheets, headers, tickets,
   events, or source links.
2. Inspect the result. Resolve every `unresolved_source_message_ids` entry
   manually; in particular, records without `room_id` stay untouched and must
   not be assigned a guessed room. A source message that already has a ticket
   by `source_message_id` but has a blank `repair_ticket_id` is a link-only
   reconciliation candidate, not a new ticket. Confirm the candidate and
   reconciliation counts with the operations owner. Repeated normalized source
   IDs in the same batch are reported as `duplicate_source_message_ids`; only
   the first row creates the ticket and event, while subsequent duplicate rows
   receive the same additive source link during apply.
3. Take and verify a read-only backup/export of the three affected sheets:
   `V2_tenant_messages`, `V2_repair_tickets`, and `V2_repair_events`. Record
   each header row and row count before proceeding.
4. Only after explicit operator authorization and the verified backup, run
   `repairTicketBackfillLegacyMessages_({ mode: 'apply', limit: 1000 })` in
   that same operator context. It creates one ticket from each eligible source
   message, preserves its original tenant/lease/message snapshots, appends one
   `legacy_backfill` event, and writes the additive `repair_ticket_id` source
   link. Existing source tickets with a blank source link receive only that
   additive link; they never receive another `legacy_backfill` event. Apply
   holds one migration-wide `ScriptLock` across its fresh scan, ticket/event
   creation, and link reconciliation, so a waiting concurrent apply rechecks
   the completed state before it can write. It does not alter non-repair rows
   or missing-room rows.
5. Reconcile counts independently: `created_count` must equal the increase in
   `V2_repair_tickets` rows. The increase in newly written source links must
   equal `created_count + reconciled_link_count`; rows already carrying a
   `repair_ticket_id` are `existing_link_count` and are not new link writes.
   `V2_repair_events` must increase by exactly `2 * created_count` (`created`
   plus `legacy_backfill`), even when multiple source rows normalize to the
   same source ID. `writes` is the exact count of migration-initiated Sheet
   cell mutation calls:
   `appendRow`, `setValue`, and `setValues`. It includes ticket/event rows,
   status projection, source links, and any header provisioning; it excludes
   read calls and `insertSheet` tab creation. A first-run single ticket on two
   new repair sheets therefore reports seven writes (two headers, ticket,
   `created` event, `legacy_backfill` event, status projection, source link);
   each additional source-link reconciliation reports one. Repeat `preview`
   and confirm that eligible rows and link reconciliations no longer appear
   before any further batch.
6. Rollback is source-code and access rollback, not destructive data removal:
   stop further apply runs, retain the backup and every appended ticket/event
   row, and revert/disable the migration caller if necessary. Any correction to
   a completed batch requires a separately authorized, audited remediation;
   never delete or rewrite the preserved legacy messages, ticket snapshots, or
   events as a shortcut.

### Task 6 verification and migration boundary

The verified implementation source candidate is
`3b12c617216040974700fa6b3238db2e9652f310` (`3b12c61`), the Task 5 code/UI
commit. The separate Task 6 documentation/release-verification record is
`73ad047ffde25ee636e197b37360b70e8fc8129f` (`73ad047`), the documentation-only
child commit whose parent is that implementation source candidate. These two
hashes have different roles; neither label identifies the fix-round commit
that carries this documentation correction. The focused contract, runtime,
migration, and privacy UI tests passed `26/26`. The complete local Node suite
ran `242` tests: `240` passed and `2` failed in the pre-existing landlord
POST/read bridge snapshot coverage. The exact failures are recorded in the Task
6 report and must not be treated as repair-ticket migration failures. The
candidate also passed `npm run validate` and all six required Apps Script syntax
checks. These checks establish a candidate source/documentation state only;
they do not establish current Google Sheets headers, row counts, deployed
Apps Script code, or Production readiness.

No real migration preview or backup reconciliation was run in Task 6. An
authorized Apps Script operator must still run the exact `preview` helper,
confirm `writes: 0`, export and reconcile the headers and row counts of
`V2_tenant_messages`, `V2_repair_tickets`, and `V2_repair_events`, and review
unresolved room IDs before any separately authorized `apply`. This boundary is
`HUMAN_REQUIRED`; a local mock is not evidence. Apply remains operator-only,
never a web request, and is outside this task.

Rollback stops further apply work and disables or reverts the migration/API/UI
caller if necessary. It retains every appended ticket/event row, original
tenant/lease snapshot, source message, and backup. Rollback must not delete,
rewrite, or remap historical data; remediation after an apply requires a new
authorization and audit record.

## 2026-10-05 billing consumption-month clarification (local candidate)

No Sheet column or migration is added. `V2_bills.bill_month` remains the rent/
collection month; electricity and equipment charges correspond to its preceding
consumption month (October collection -> September usage). Configured summer
months apply to consumption, not collection. Saved paid amounts are immutable;
unpaid bills change only through explicit authorized corrections. Closed room
accounts are not eligible for meter/bill work. Owner-confirmed continued
occupancy is calculation-only and audit-recorded, not a lease-date amendment.
## 2026-10-07 房源手動網址（加欄候選）

`V2_rooms.room_website_url`：選填 HTTPS 網址、最多 2048 字，空白代表無手動
網址。與 `V3_listing_integration_snapshots.independent_site_url` 分開保存。
只有已授權、精確找到 Workspace 房間後的網址保存才補上缺少欄名；不批次
改寫既有房間，不刪舊欄，不改任何帳務。讀取缺欄視為空白。回退程式保留
此欄及已保存網址，不删除資料。

2026-10-07 封面連動候選：`room_website_cover` 是 API 衍生投影，不是新 Sheet
欄位。從已保存網址讀公开房源第一張照片；圖片 URL 與狀態只作短期公開
快取，失效後重取。既有網址不需重新保存即可在讀取時取圖；不建立或更改
V3 listing binding，不改房間／租約金額。程式回退不影響已保存網址。

## 原生報修派工附加事件（2026-10-10，本地候選）

正式表 **未 migration**。operator-only `repairDispatchMigrate_()` 在明確部署
授權後只建立 `V2_repair_dispatch_events`，既有同名不同 header 拒絕。HTTP/讀取
不建立此附加表。原 `V2_repair_tickets` 的工單 ID、房間/房客/租約快照不改。

表頭依序：`workspace_id, entity_id, event_id, request_id, actor_id, operation,
payload_json, version, state_json, created_at`。`entity_id` 是原 repair_ticket_id，
或 `partner:<uuid>` 合作對象 ID。每列包含該次完整業務狀態與稽核，同列提交；
短 ScriptLock 內核對 Workspace、live membership、版本及冪等。讀取最後一列
重建最新狀態；提交結果不明依 request_id 的事件判定，不覆寫既有事件。

合作對象 state：公司/個人、啟用、members LINE UID/manager/worker/contact、
skills、property_id（空白為全 Workspace）、priority、固定價及適用工種。
派工 state：原 ticket_id、mode、work_kind、房東核准 work_summary/location/
instructions、stage、invitations、quotes、assignment、approved/actual_amount、
completion revisions、private attachments、公開回覆及 history/request_id。
前端選擇同額或多公司不授權；核准/固定價接單只產生一個 assignment，撤銷其餘。

狀態相容：sourcing/awaiting_approval→open；assigned/in_progress→in_progress；
awaiting_acceptance→awaiting_confirmation；completed/cancelled→closed。
房東歷史保存，房客僅透過原 tenant allowlist 的公開 status/note 讀取；不能取得
dispatch state、公司成員、報價、位置指引、附件、歷史房客訊息或租約快照。

照片存 Drive PRIVATE。新增 property key 為
`CMWEBS_REPAIR_PRIVATE_DRIVE_ROOT_FOLDER_ID`；缺少時拒絕 upload，不借用身份證或
合約資料夾。表內只存受保護 file_id/metadata；下載 API 重驗權限並回傳圖片內容，
不建立公共 Drive URL。state_json 長度限制45000字元，附件每工單30張；達上限
明確拒絕，不刪除歷史。journal 目前逐表掃描，擴大用量前需量測與索引/封存設計。


## C6 D1 Workspace expression indexes — 2026-10-16 (undeployed)

`cloudflare/read-api/migrations/0005_read_scope_indexes.sql` adds one nonunique
`idx_read_scope_<table>` index to each of the19 replica tables with workspace_id.
The indexed expression is exactly
`upper(trim(COALESCE(json_extract("workspace_id",'$'),'')))`,matching existing
scoped selections without changing stored JSON values,fields,keys,uniqueness,
row order or authorization. V2_users and sync_runs are unchanged. Prior SQL
migrations0001–0004 are byte-preserved. This does not change Google Sheets.

Actual local same-database500-room regression preserves complete raw JSON and
query order while rows_read falls21886→5742. See09-TEST-MATRIX.md for limits,
write/delete/type coverage and retained failed performance gates. Index storage
and maintenance overhead apply;no remote migration/deployment is claimed.
Rollback before release:revert this increment. After a future authorized release,
review an additive migration dropping only these19 named indexes;retain every
row and previously provisioned migration. Performance/device gates stay open.

## 2026-11-03 V3 `line_channels` (Cloudflare D1)

Migration `cloudflare/read-api/migrations/0010_line_channels.sql` adds one row per
Workspace: login channel ID, LIFF ID, messaging channel ID, webhook key, status,
`encrypted_secrets`, `verified_at` and `updated_at`. Channel IDs, LIFF ID and
webhook key are unique. Status is `draft`, `verifying`, `active`, `suspended` or
`revoked`; revoking removes the ciphertext. Secrets use AES-GCM with the Worker
secret `LINE_CHANNEL_SECRET_KEY`, bound to the Workspace ID. Not applied to
Production yet. This table is not synced from Google Sheets.

## 2026-11-12 V3 LINE webhook events (Cloudflare D1)

Migration `0011_line_webhook_events.sql` adds `line_channels.bot_user_id` (the
Official Account's user ID, set when the channel is verified and cleared on
`upsert`) and the table `line_webhook_events`: `webhook_event_id` (primary key),
`workspace_id`, `status` (`pending`, `forwarded`, `failed`), `received_at` and
`updated_at` in milliseconds. It stores no message content. Rows older than seven
days are deleted as new webhooks arrive. Apply it before deploying the Worker
that uses it. Not applied to Production yet.

## 2026-11-12 V3 LINE channel setup evidence (Cloudflare D1)

Migration `0012_line_channel_setup.sql` adds three nullable columns to
`line_channels`: `previous_webhook_endpoint` (the webhook URL CMWebs replaced,
kept for rollback), `webhook_verified_at` and `provider_checked_at`. A channel can
become `active` only when both timestamps and `bot_user_id` are set. Not applied
to Production yet.

## 2026-11-12 V3 rich menus (Cloudflare D1)

Migration `0013_line_rich_menus.sql` adds `line_rich_menus` (one row per
Workspace: palette, template, tenant and landlord menu IDs,
`previous_default_menu_id`, `default_enabled`, `updated_at`) and
`line_rich_menu_users` (Workspace, LINE user ID, `landlord` or `tenant`) so a new
template can relink people. The two menus are the two tabs of one menu, switched through the aliases
`cmwebs-tenant` and `cmwebs-landlord`. Images are `assets/line-rich-menu/<menu>-<palette>.png` (2500×1686),
rendered by `scripts/generate-line-rich-menu-images.mjs`; the Worker checks
their SHA-256 from `src/line-rich-menu-images.js`. Not applied to Production yet.
