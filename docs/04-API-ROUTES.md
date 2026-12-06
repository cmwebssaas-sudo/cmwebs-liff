# CMWebs V2 API Routes

## 2026-11-05 繳費月曆可直接開房客、存檔逾時改為核對（本機候選，未部署）

`landlord_payment_calendar` 的 `rooms[]` 多回傳 `tenant_id`：先用房間目前的房客，
沒有時用範圍內最近一張帳單或租約的房客；姓名與 ID 不同人時不合併。帳款頁按有房客的
房間格子或列，就開 `landlord-tenant-detail.html?tenant_id=`；空房不能按。
`landlord_room_save` 前端等待改為 90 秒，逾時後重新讀 `landlord_properties_init`
核對是否已存，不會重送寫入。帳單存檔成功後先顯示「已儲存，正在更新畫面」。沒有新增
route 或 Schema。

## 2026-11-05 作廢文件不再列出（本機候選，未部署）

`landlord_contract_documents_init` 只列出 `V2_contract_documents.status` 為
`stored`（或空白）的文件；`landlord_contract_document_download` 對其他狀態回
`DOCUMENT_NOT_FOUND`。作廢只改狀態欄，文件列與 Drive 檔案都保留，可改回
`stored` 復原。沒有新增 route 或 Schema。

## 2026-11-04 帳款頁繳費月曆（本機候選，未部署）

新增唯讀 `landlord_payment_calendar`（JSONP／桌面 bridge，房東 Workspace 讀取權限，
dispatcher 為 `apps-script/程式碼.js`）。不接受參數，伺服器以台北日期取本月與前兩個月。
回傳 `months[]`（每月房間數、已開帳單數、已繳／未繳／逾期／未開單／空房戶數與金額）
及 `rooms[]`（房間、物件名稱、房客姓名、三個月 `cells[]` 狀態與未繳金額，依逾期天數、
未繳、未開單、已繳、空房排序）。已繳／未繳沿用 `landlord_arrears` 的 canonical 規則，
作廢帳單不計；停用房間若在範圍內仍有帳單也列出。空房以租約起訖（含退租搬出日）判斷，
待簽或作廢租約不算入住。只讀 properties、rooms、contracts、bills、tenants，不回傳
LINE ID、電話或銀行資料，不寫入任何資料；帳款頁在欠款清單顯示後另外讀取，
`landlord_arrears` 的讀取範圍不變。

## 2026-10-09 郵局入帳人工確認（本機候選）

新增 POST-only `landlord_bank_receipts_init`（read）及
`landlord_bank_receipt_confirm`（payment_write），dispatcher 為 `apps-script/程式碼.js`。
授權只讀 POST body 的 landlord_session_token/request_id 或 provider-verified id_token；
裸UID、query credentials與GET拒絕。沿用response_mode=bridge及request_id。
confirm 的 input_json 只含 receipt_id、bill_id、decision（confirm／other）；
Workspace、目前金額及角色由伺服器重新解析。收信不銷帳，房東確認後才呼叫既有
正式settlement；init可完成已提交交易的尾端修復，不能啟動新付款。
完整啟用／回退與驗收邊界見 [BANK-EMAIL-RECEIPTS.md](BANK-EMAIL-RECEIPTS.md)。

抄表 review-only 舊租約相容：contracts 已經由既有 Workspace／legacy landlord_id 權限篩選；空白 workspace_id 不再次排除。唯讀副本採房間授權 Workspace 查找上期電表，不寫回 Schema 或租約；出帳資格不變。

舊房客兩個 scope 欄位均空白時，只能經已授權 room／contract 共同精確 tenant_id 關聯取得唯一列，並通過帳號狀態檢查供 review 讀取。不得以 LINE/user_id、姓名、房號或未授權租約猜配；重複與顯式外部範圍拒絕。寫入流程的 tenant／contract 及付款權限不變。

## 2026-10-02 房客租約金額讀回（v205／Pages已發布）

既有 `landlord_tenants.contract_history` 及 `landlord_contract_documents_init.contracts` 的租金、管理費、押金、電費單價、設備耗損單價、其他固定費與繳款日為唯讀 number／null。明確0不得由legacy alias覆蓋；canonical空白才取既有alias，缺失／非法非負數回null而非捏造0。文件回應另保留同租約的費用說明、紙本來源與簽署方式，既有Workspace／房東／合約filter不變。

房客摘要只接受明確 `current_contract_id` 唯一匹配，不用歷史推定flag、房間預設或帳單替代；null顯示未提供。原寫入與續約預設normalizer不變，不新增route或Schema，不回寫任何資料。

## 2026-10-02 紙本補登金額與待起租房客（本地候選，未發布）

- 既有 `landlord_contract_paper_backfill` 在同一交易同步 `V2_rooms.rent_amount`、`management_fee`、`deposit_amount`；零元管理費是明確值，失敗與房客／租約／文件／檢視一起回滾。不改已出帳、不在讀取時修資料、不自動遷移舊列。
- `landlord_tenants` 的 scheduled-paper fallback 僅接受已補登的 `paper_backfill`／`upcoming` 或 `pending_start`，且 Workspace、property、房客、房間與雙方 current 指標精確一致。回傳 canonical `tenant_id`、`contract_start_date` 與待起租狀態，便於查看既有文件／初始電表；起租後及到期後仍保留同一房客，不將未簽電子草稿當成房客。
- `landlord_properties_init` 增加唯讀 `has_upcoming_contract`、`contract_start_date`；`effective_status=upcoming`／標籤「待起租」不表示今天已入住。仍不允許重複建立房客或封存。已簽紙本在台北起租日開始才以有效出租狀態顯示，不回寫狀態列。
- 待起租房間依已 scoped 的 `room.current_contract_id` 取 canonical 租約，並核對實際房客的 Workspace／property／room／current 指標；不以較晚日期的已取消舊租約蓋過目前紙本租約，重複 ID fail-closed。起租日後的 active-map 候選仍需通過相同完整核對，不能因日期已到而略過關聯驗證。
- 既有 `contract_history` 增加唯讀 `effective_contract_status`，保留原 `contract_status`；只對完整、日期有效的 scheduled paper 記錄按台北日期推導 active／expired。詳細頁的按鈕及實際點擊、既有續約建立／核准啟用與退房狀態 guard 使用相同推導，不變更 Workspace／角色／room pointer／sibling 驗證。未起租仍不開放續約或退房；讀取不回寫紙本狀態，只有既有明確續約核准才封存前版。
- 房間→租約→Workspace 的帳務預設優先序、原有 Workspace／角色驗證及私人文件授權不变；沒有新增 route／Schema。已補登但房間保留舊金額的個案需另以已驗證的既有房間編輯流程定點同步，不重送補登或重建租約。

## 2026-10-02 房客 ID 原始值修復（本地候選）

`landlord_tenants` 保留內部不區分大小寫的 lookup key，但回傳儲存的原始
`tenant_id`，並以同一原始值建立 `contract_history`。不可把 uppercase map key
當成租約、文件或初始電表的外部識別。沒有新增 route、權限或 Schema。

舊大寫詳細頁網址只在已驗證的 Workspace 房客回應中解析唯一匹配，後續文件、
電表與寫入仍使用伺服器回傳的原始 ID 並保留既有嚴格權限／關聯檢查。
回應中出現多個大小寫等價 ID 時停止載入；不改儲存資料或公開私有檔案。
本地候選尚未發布，正式後端仍為 v201。

## 2026-12-06 租約到期未續簽時功能照常

房客租約到期、續約仍是 `pending_tenant_signature` 而房客照常居住時：

- 郵局入帳自動對帳：已學習的付款帳戶以房客比對，不再要求帳單與當初學習的
  `contract_id` 相同，所以續約版本的帳單也能自動銷帳（仍須金額相同且唯一）。
- 房客端 `tenant_home`、`tenant_bills` 與付款回報：房客仍解析到原租約，但帳單以
  「同一租約家族」比對——`contract_family_id`（或 `renewed_from_contract_id`）相同、
  同房客、同房間的合約都算同一租約，因此續約帳單會顯示、可回報付款；其他合約的帳單
  仍被拒絕（`BILL_ID_SCOPE_CONFLICT`）。
- 房東首頁房客數：結束日已過但仍為 active 的租約照樣計入。

不新增 route、不改資料。

## 2026-12-06 續約接續上期電錶

`landlord_billing_init` 與 `landlord_bills_generate` 的上期電錶依序取：同租約前期帳單、
同租約入住初始電表、續約前租約（`previous_contract_id` 鏈，必須同房客、同房間，
最多 10 層）的最後一期帳單。最後一種的 `previous_meter_source` 仍為 `previous_bill`，
標籤為「續約前租約帳單 yyyy-MM」並鎖定。前一份合約 ID 重複時不接續。不新增 route、
不改資料、不改舊合約；續約未簽時仍以續約版本計算租金。

## 2026-11-14 紙本續約簽署

房客不線上簽續約時，房東在房客詳細頁的待簽續約版本上按「下載合約（紙本簽署）」，
把 PDF 傳給房客；房客手簽回傳後按「上傳已簽合約」。兩個 action 都是 POST-only，
與入住初始電表同一套驗證：Email 用 bridge `input_json`，手機用
`{action, session_token, input}` 的房東 review session；Workspace 與角色由後端解析。
只用於 `signing_mode = renewal`、狀態 `pending_tenant_signature`／`awaiting_tenant_signature`、
房客尚未線上送出簽署的合約；新房客的紙本合約仍走 `landlord_contract_paper_backfill`。

| Action | Policy | Input / Result |
|---|---|---|
| `landlord_contract_paper_signing_document` | `contract_write` | `contract_id`。把這個版本存下的 `contract_content` 轉成 PDF（線上簽署欄改為手簽與日期欄，表上全文不變），存成 `paper_unsigned_contract` 文件；同一份全文再按回傳同一份文件。回傳 `document_id`、`file_name`，前端再用 `landlord_contract_document_download` 預覽、下載或分享。同步政策視為讀取，不觸發寫入保護。 |
| `landlord_contract_paper_signing_upload` | `contract_write` | `contract_id`、`paper_signed_at`（YYYY-MM-DD，不晚於台北今天）、`idempotency_key`、`files`（1–10 個 JPG／PNG／PDF，各 8MB 內）。檔案先存成 `paper_signed_contract` 文件（鎖外），再於 `ScriptLock` 內重新檢查狀態、以 `landlordInitiatedContractFinalizeApproval_` 讓續約生效，記錄 `tenant_signed_at`、審核人與 `紙本簽署：` 備註，並取消仍為 pending 的線上邀請。生效失敗時移除本次新存的檔案。同一 `idempotency_key` 完成後再送回 `IDEMPOTENT`。 |

錯誤碼：`PAPER_SIGNING_RENEWAL_ONLY`、`CONTRACT_NOT_PAPER_SIGNABLE`、
`TENANT_ALREADY_SIGNED_ONLINE`、`PAPER_CONTRACT_CONTENT_MISSING`、`PAPER_CONTRACT_PDF_FAILED`、
`INVALID_PAPER_SIGNED_DATE`、`PAPER_FILES_REQUIRED`，以及 finalize 的 `CONTRACT_FINALIZATION_*`。

## 2026-10-01 入住初始電表修復

`landlord_tenant_initial_meter_init` 與 `landlord_tenant_initial_meter_save` 均為
POST-only，不接受 JSONP／GET 的裸 LINE UID。桌面沿用 Email session hidden-iframe
bridge，手機沿用已核對的房東 review session；由後端解析 Workspace 與目前角色。

| Action | Policy | Input / Result |
|---|---|---|
| `landlord_tenant_initial_meter_init` | `read` | `contract_id`, `tenant_id`；回傳同租約 `first_meter_reading`、`has_initial_meter`、`can_fill` 與初始電表照片 metadata |
| `landlord_tenant_initial_meter_save` | `contract_write` | 同上，加必填非負有限 `first_meter_reading`，選填 JPG／PNG `initial_meter_file`（8MB）；只補缺失值，既有值只接受相同值／照片補傳 |

Email save 使用 `input_json`；手機 JSON 使用 `{action, session_token, input}`。
讀數 `0` 有效，空白／null／布林／非有限值無效；未核對的租約／房客／房間、
跨 Workspace、重複或不一致 checkin 關聯在寫入前拒絕。既有 checkin 的 Workspace
空白時回 `INITIAL_METER_SCOPE_CONFLICT`，不追加第二列或做 migration。不建立新房客或租約、
不完成入住、不交付鑰匙、不通知 LINE、不改已出帳。

`landlord_contract_paper_backfill` 新增必填 `first_meter_reading`，選填
`initial_meter_file`、`selfie_file`。讀數與私有文件一起納入交易／回滾和冪等 hash。
全部沿用既有 `V2_tenant_checkins`／`V2_contract_documents` 欄位，不自動 migration。

## Canonical baseline

This inventory is generated from the verified, immutable Production Apps Script
**Version 85** source snapshot. It is a local Gate 0 canonical-source candidate,
not a deployment instruction and not evidence that the repository has been
deployed.

- Dispatcher: `apps-script/程式碼.js`
- Route count: **84** unique `v2Action` routes, plus 6 V2.1 POST-only
  landlord Email auth actions that are intentionally outside the JSONP route
  inventory
- Source tree SHA-256: `c24e33ee91dec312d288fab508e09d8b4c9fefcc3c8eb84ab8b2486a4b2930d0`
- Scope: read/write route definitions only; every write route still requires its
  existing Workspace, role, and authorization checks.

## 2026-09-07 formal release additions

The formal release merged as PR #127 (`f7c3361f`) adds the following routes.
They are not part of the historical immutable Version 85 baseline above; the
existing Production Web App deployment now serves Apps Script Version 173 and
the previous Version 172 remains the rollback target:

```text
landlord_monthly_bill_notifications_send
landlord_settings_upload_payment_account_cover
tenant_payment_account_cover
```

月帳單排程入口 `runV2MonthlyBillNotifications`（不是新增公開 route）：台北時間每月 5 日 12:00 起，每 5 分鐘檢查已建立、未繳且 `not_sent` 的當月帳單；5 日中午前直接回傳 `MONTHLY_BILL_NOT_DUE`，後續日保留補送。回傳 metadata 增加 `dispatch_hour`、`local_hour`。短 ScriptLock＋`V2_MONTHLY_BILL_DISPATCH_CLAIM` Script Property 原子認領，通知前釋放锁；重疊入口回傳 `MONTHLY_BILL_DISPATCH_BUSY`，10分鐘過期或 finally 釋放，防止兩入口重送房東摘要。原催繳排程與手動發送權限不變；沒有自動建立或改價帳單。

It sends only the selected month’s existing `issued` and unpaid bills whose
`sent_status` is `not_sent` or `failed`, after the existing Workspace and
send-permission checks. The released source therefore has 87 routes; the
canonical 84-route inventory remains the historical Version 85 baseline.

`landlord_settings_upload_payment_account_cover` accepts a private JPG/PNG
cover image through the authenticated landlord POST bridge, binds it to the
requested `payment_account_id` (or the current Workspace default for legacy
callers), and stores only private Drive file metadata in
`V2_workspace_payment_accounts`. The API response never returns a Drive file
ID. `tenant_payment_account_cover` resolves the authenticated tenant's
active-contract Workspace and returns the active account's cover image only
through the same tenant route; it does not accept a client-supplied Workspace,
landlord, or Drive identifier. Deployment must set the Script Property
`CMWEBS_PAYMENT_ACCOUNT_COVER_DRIVE_ROOT_FOLDER_ID` to a private Drive folder
before upload is enabled. The Apps Script bridge response is emitted to the
caller top window from the `*.googleusercontent.com` sandbox; the landlord
client accepts only that Apps Script sandbox origin together with its exact,
per-request nonce. Cover upload lock acquisition is bounded at 8 seconds and
returns `PAYMENT_ACCOUNT_COVER_BUSY` rather than leaving the caller to infer a
transport timeout.

`landlord_bill_manual_settle` keeps its canonical V2 payment, bill, and view
updates under a bounded 8-second ScriptLock attempt. A contended request returns
`REQUEST_BUSY` before the caller timeout. Once the canonical settlement is
durable, the lock is released before the optional LINE notice and audit/access
logging; those post-commit failures remain warnings and never undo or invite a
duplicate payment. The landlord caller permits this one non-idempotent request
up to 60 seconds but still never automatically retries it.

The static landlord caller treats this as a non-idempotent write: it does not
automatically retry on `API_TIMEOUT`. It refreshes the read-only notification
status and tells the landlord to confirm the per-bill `已發送` marker before
choosing a subsequent action.

The older Gate 0 checklist value of 68 routes is superseded for this Version 85
candidate by this evidence-backed inventory. Any later route change must update
this document and its static validation.

### 2026-09-18 one-time test bill archival (Production Version 190)

`landlord_bill_test_archive_candidates` is the read-only companion route used
by the arrears page to identify unpaid bills whose room account is already
closed. It is intentionally separate from `landlord_arrears`, so the normal
arrears fast path still reads only its existing property and bill sources.
It returns bill and room identifiers needed to render the one-time cleanup
button and does not change billing data or expose prior-tenant details.

`landlord_bill_test_archive` is a bounded landlord write route for cleaning up
test data after a room account has been closed. It requires the authenticated
Workspace landlord's existing payment-write permission, resolves the bill and
room inside that Workspace, and then requires all of the following:

- the room account is inactive, disabled, closed, or archived;
- the bill is unpaid; and
- the bill has no payment record and is not already voided.

The route accepts `bill_id` and a required `archive_reason`. It writes the
existing cancellation fields and `bill_status=cancelled` (the canonical
billing reader treats this as voided), keeps the bill row and view history,
and records the authenticated actor, timestamp, target, and reason in the
Workspace operation audit. It never creates a payment, sends LINE, deletes
data, or treats `test=1` as an authorization signal. Repeated calls on an
already voided bill are handled by the shared cancellation service without
rewriting the original cancellation record.

`landlord_bill_void` (2026-12-06) is the general landlord void for an unpaid
bill that should not exist, for example a month issued after the tenant had
already moved out. It accepts `bill_id` and a required `void_reason` (3–300
characters) and uses the same path as `landlord_bill_test_archive` without the
closed-room requirement: Workspace `payment_write` policy, bill resolved inside
the Workspace, unpaid with no payment record, then `cancelV2BillForAccess_`,
which also requires an owner or admin membership and rechecks everything under
the script lock. The bill keeps its row with `bill_status=cancelled`, so it
leaves arrears, automatic reminders and revenue. No payment is created and no
LINE message is sent. A second call on a voided bill returns
`BILL_ALREADY_VOIDED`. The arrears page shows 「作廢帳單」 on every unpaid bill
that is not a closed-room test candidate. Desktop Email sessions reach it
through the POST bridge: the principal comes from the Email session and then
takes the same proxy and cancellation checks. Void a bill **before** contract
checkout, because checkout marks every unpaid bill on the contract as paid.

## Route inventory

### 2026-09-29 V2 room-occupancy and LINE-return correction (Production Version 193 / PR #178)

`landlord_properties_init` still derives `has_active_contract` only from a
currently valid contract. If no current lease remains but the room still links
an active tenant, the room view reports `effective_status=needs_review`,
`effective_status_label=待核對`, and `needs_occupancy_review=true` instead of
calling the room vacant. This is a read-only reconciliation warning; it does
not extend a lease, assert physical occupancy, or update a Sheet row. The
property UI omits duplicate tenant creation, room editing and room archival
actions until the landlord reconciles the records. A room with no linked active
tenant retains the existing vacant behavior, including after a lease ends.
The server also rejects changing the status or archiving a room still linked
to an active tenant or a dangling tenant pointer, even when its stored status
says vacant. A room with a current active lease can still update ordinary
fields; its effective status remains occupied. This is a guard, not a migration
or automatic lease extension.

The LINE-only `landlord-tenant-create.html` and `landlord-tenant-checkin.html`
entry flows now carry a one-shot sessionStorage intent through LINE OAuth so
the desktop Email landing mode does not intercept their return. No new API
route is introduced, and Email sessions are not accepted as native contract
write sessions.

The existing `landlord_property_save`, `landlord_property_archive`,
`landlord_room_save`, `landlord_room_account_toggle`, and
`landlord_room_archive` actions also accept the controlled `doPost` Email
bridge. They require an opaque `landlord_session_token` and `request_id` in
the POST body; the server resolves the principal and passes only its verified
LINE identity and session Workspace ID to the existing permission-checking
handlers. The handlers resolve access against that exact Workspace, rather
than whichever Workspace becomes active later. A missing session Workspace
fails closed. Explicit `enabled=false` is preserved for account toggles.
For form bridges the dispatcher decodes the raw POST body rather than the
Apps Script `e.parameter` merge, which may also contain query parameters.
Neither a browser-supplied LINE UID nor a query parameter authorizes a write.
The existing LINE JSONP routes remain unchanged. Version 193 and the public
Pages files were read back after release; authenticated writes and 502 record
reconciliation have not been exercised.

### 2026-09-23 formal Workspace room center (Production Version 192 / PR #173 + PR #175)

`landlord_room_center_init` is a read-only landlord route for the formal room
center. It resolves the authenticated landlord's current Workspace and returns
all matching room rows, including archived rows when the caller sends
`include_archived=1`. The response is an explicit allowlist containing only
room/property identifiers, room status, account status, rent, management fee,
and utility rates. It does not reuse `landlord_properties_init`, and therefore
does not return tenants, contracts, bills, deposits, owners, payment accounts,
or repair data. Email sessions use the existing authenticated POST bridge;
mobile LINE sessions use the existing JSONP read path. Version 192 also puts
the route on the request-local read snapshot allowlist and fixes the page to
pass the formal Apps Script URL to the shared client; without that URL the
browser would call the GitHub Pages document and parse HTML as JavaScript.
The room-source integration candidate additionally reads optional
`V3_listing_integrations` and `V3_listing_integration_snapshots` tables, scoped
to the authenticated Workspace. Snapshots must match the exact room and bound
listing ID. The `z3house` projection exposes only public title, HTTPS thumbnail,
public site URL, publication status and synchronization metadata. Missing tables
leave cards explicitly unbound; no schema or binding is created automatically.
The route does not write Sheets or create bindings. The 2026-10-07 cover repair
may read public z3House room pages as described below. Version 191
is the rollback target.

### 2026-09-09 settlement timeout repair (version179 / PR138)

### 2026-10-07 房源手動網站網址

入住狀態一致性（正式Version219／PR237）：`landlord_room_center_init` 的每間room新增
`effective_status`（occupied/upcoming/needs_review/vacant/既有停用狀態）。
保留原room_status；用Workspace範圍內的租約／房客關聯套用管理頁canonical
判定，重複／衝突關聯與到期仍有房客保留待確認。僅輸出狀態，不輸出房客姓名、
tenant_id、contract_id或合約日期。無新route、Schema或寫入。

`landlord_room_website_save` 寫入路由接受 `room_id`、`room_website_url`。
LINE 使用既有受保護 POST bridge 傳送 ID token，由 LINE provider 驗證後
取得 principal；GET 明確拒絕網址寫入，不接受 caller-supplied UID。
Email 使用已驗證 session/principal 的 POST bridge，
Workspace 由後端 principal 決定。owner/admin/manager 才可修改自身 Workspace
房間。只保存 `V2_rooms.room_website_url`，不改租金、狀態、租約或同步綁定。
空字串清除，非空值限 HTTPS、2048 字及無帳號密碼；寫入不自動重試。
手動網址优先於公開房源同步網址；缺少手動網址才使用已綁定同步網址。

### 2026-10-07 房源網址封面連動（修復候選）

上述 save 回應及 `landlord_room_center_init` 的房間投影增加
`room_website_cover: {url, status}`；status 為 available／missing／unavailable／
unsupported／none。由後端從已授權房間的手動網址推導，不接受 caller 傳圖片。
僅讀 HTTPS `<site>.z3house.com/spaces/<slug>/` 公開房源頁，排除 admin、port、
帳密與任意外站，不跟隨 redirect、不攜帶登入憑證。取房源照片集第一張
same-origin `/api/public/media/<uuid>`，不取 logo 或 og:image。

2026-10-07 分享／圖庫（正式後端218）：增加 `photos: string[]`，按公開
照片集的 img src 順序去重，最多100張，既有 `url` 仍為第一張供舊版相容。
僅已授權房間的手動網址或 bound 公開同步網址可作查詢來源；手動值優先。
快取鍵更新為 room-gallery-v2，命中時逐張重新檢查同來源 public media UUID。
無新 route、無 Schema 變動，保存仍僅改房源網址。需前後端一起發布。
分享只接受同一 z3House 公開 spaces 路徑，去除 query／fragment，使用中性
標題「查看房源」。其他 HTTPS 網址可照常保存／查看，但不開啟分享。

冷查詢按唯一網址平行 fetchAll；只快取公開圖片 URL／狀態（成功6小時、
失敗60秒），不快取 HTML、房客或金融資料。保存同網址會重新取圖。保存
先完成網址寫入並釋放 ScriptLock，取圖失敗仍回保存成功；前端提示照片
不可取得，不自動重送寫入。清除手動網址清除衍生照片並恢復既有 exact-bound
快照 fallback。無新路由、Sheet 欄位、綁定或批次遷移。

`landlord_bill_manual_settlement_status` adds one GET route (88 current source
routes). Inputs: authenticated LINE identity and `bill_id`. Workspace read policy
and bill scope are required. Response data: `bill_id`, boolean `committed`, and
`state` (`pending`, `unconfirmed`, `committed`). No financial write or notification
is performed. A one-millisecond lock attempt avoids reading a half-transaction.
Only a paid, non-void canonical bill with its matching confirmed payment and
matching amount is considered committed. A missing arrears-list entry is never
proof of payment. No Email/POST capability is added.

On settlement transport uncertainty, the client makes one 30-second status read,
not repeated five-second full arrears reads. If unknown, subsequent clicks in
that page session are status checks only. Reloading does not preserve this UI
guard; existing server-side settlement idempotency remains mandatory.
`MANUAL_SETTLEMENT_TIMING` logs contain only stage and elapsed milliseconds,
not bill IDs, account numbers or amounts. Original write latency remains under
investigation; this candidate does not claim a faster canonical write.

```text
landlord_announcement_retry
landlord_announcement_send
landlord_announcements_init
landlord_arrears
landlord_bill_manual_settle
landlord_bill_manual_settlement_status
landlord_bill_notifications_init
landlord_bill_notifications_send
landlord_bill_reopen
landlord_bill_test_archive_candidates
landlord_bill_test_archive
landlord_bill_void
landlord_billing_init
landlord_bills_generate
landlord_bill_apply_initial_rent_credit
landlord_contract_signing_review_auth_init
landlord_contract_signing_review_auth_status
landlord_contract_signing_review_update
landlord_contract_signing_review_update_status
landlord_contract_signing_review_update_submit
landlord_contract_signing_reviews_fetch
landlord_contract_signing_reviews_fetch_status
landlord_contract_signing_reviews_init
landlord_contract_document_download
landlord_contract_documents_init
landlord_contract_request_update
landlord_contract_requests_init
landlord_entry_status
landlord_home
landlord_home_bootstrap
landlord_invitation_accept
landlord_invitation_init
landlord_line_logs
landlord_message_update
landlord_messages_init
landlord_notification_mark_read
landlord_notifications_init
landlord_notifications_mark_all_read
landlord_onboarding_complete
landlord_onboarding_init
landlord_onboarding_save
landlord_paid_bills_init
landlord_payment_calendar
landlord_payment_report_settle
landlord_payment_report_update
landlord_payment_reports_init
landlord_revenue_dashboard_init
landlord_properties_init
landlord_property_archive
landlord_property_save
landlord_register_submit
landlord_room_archive
landlord_room_save
landlord_room_account_toggle
landlord_send_tenant_message
landlord_settings_init
landlord_settings_save_payment
landlord_settings_set_default_payment
landlord_settings_upload_payment_account_cover
landlord_settings_save_preferences
landlord_settings_save_profile
landlord_settings_save_workspace
landlord_team_init
landlord_team_invite_cancel
landlord_team_invite_create
landlord_team_member_remove
landlord_team_member_update
landlord_tenant_checkin_save
landlord_tenant_checkin_send_welcome
landlord_tenant_checkins_init
landlord_tenant_create
landlord_tenant_create_init
landlord_tenants
landlord_workspace_activity_init
landlord_workspace_context
landlord_workspace_create
landlord_workspace_switch
tenant_bills
tenant_bind_submit
tenant_binding_status
tenant_contract_init
tenant_contract_auth_init
tenant_contract_auth_status
tenant_contract_artifact_upload_submit
tenant_contract_artifact_upload_status
tenant_contract_sign_submit
tenant_contract_sign_status
tenant_contract_request_cancel
tenant_contract_request_submit
tenant_contract_requests
tenant_contract_renewal_intent
tenant_home
tenant_message_init
tenant_message_submit
tenant_payment_report_init
tenant_payment_report_submit
tenant_payment_account_cover
```

## Payment-report and bill-display contracts

### Tenant-visible bill adjustments

- Local candidate 2026-10-05: `landlord_billing_init` returns
  `electricity_usage_month` both at top level and per item: the month preceding
  `bill_month`. Seasonal equipment rates use this consumption month, respecting
  room/lease/Workspace summer settings; rent and due dates retain bill month.
- `landlord_bills_generate` accepts `confirm_occupied_after_expiry:true` only
  after explicit owner confirmation. Server rechecks the authorized room,
  still-linked active tenant and eligible past-end lease; completed checkout,
  ended leases, foreign scope and inactive/closed/disabled/archived rooms remain
  excluded. Calculation uses original monthly rent without changing lease dates.
  Confirmation is recorded in the existing billing audit detail and returned
  per generated item. Existing unpaid correction still requires bill ID and old
  total. No automatic renewal or bulk selection of review entries.
- `items[].existing_bill` includes due date, other amount, discount and both note
  fields for read-only reconciliation after a transport failure. UI confirms
  matching saved values and expected recalculated total only; it never
  automatically retries a billing write. `expected_saved_total_amount` is a UI
  reconciliation hint, not a server-authorized price; server calculates totals.
  Backend and frontend publication remain pending for this candidate.

- Local candidate 2026-10-05: `landlord_billing_init` additionally returns
  `items[].needs_occupancy_review` and `summary.occupancy_review_count`.
  Still-linked active tenants with a past-end lease remain visible for review;
  completed checkout, archived/inactive tenants and foreign Workspace rows are
  excluded. `billable_room_count` excludes these review-only entries. This is
  not automatic renewal or permission to create a new bill.
- Local candidate: explicit correction through `landlord_bills_generate` uses
  `edit_existing_bill:true`, exact `bill_id`, and `expected_total_amount`.
  Server rechecks unpaid status, lease/tenant identity and current total under
  the existing lock/Workspace permission. The original bill ID is updated;
  `discount_amount` is the replacement total discount, not an incremental credit.
  Paid bills remain locked; absent/stale identity or total fails without writes.
  No new route or schema is introduced. Production deployment is pending.

- `landlord_bills_generate` accepts two separate text fields: `note` remains a
  landlord-only internal note, while `tenant_visible_note` is the explanation
  that may be displayed to the tenant.
- `tenant_bills` returns `discount_amount` and `tenant_visible_note`, but never
  returns the landlord-only `note`. The tenant bill detail renders the discount
  and its tenant-visible explanation when present.
- `tenant_bills` and `tenant_payment_report_init` return a top-level
  `payment_account` for the authenticated tenant's active-contract Workspace.
  They first select that Workspace's non-archived default receiving account
  (or its first eligible account). Only when no usable Workspace receiving
  account exists may they use bank fields from that already-authenticated
  tenant's single active contract in the same Workspace. If that contract has
  no usable account, they may use exactly one active `V2_landlords` row whose
  `workspace_id` is the same verified Workspace. Its `landlord_id` normally
  comes from the contract; when the legacy active contract omits that field,
  the route may derive it only through one active `V2_rooms` row and one active
  `V2_properties` row with exact matching `workspace_id`, `room_id`, and
  `property_id`. Room and property rows identify the landlord but never supply
  bank fields, and legacy bill data is never used for this tenant billing
  fallback. They expose only
  `bank_code`, `bank_name`, `branch_name`, `bank_account`,
  `bank_account_name`, and `payment_note`; they return `null` when no usable
  receiving account is configured. The primary tenant bill page, bill detail,
  and payment-report page render this as the transfer instruction and do not
  receive Workspace, contract, member, or audit data.
- `landlord_settings_init` returns every non-archived Workspace receiving
  account in `payment_accounts`. `landlord_settings_save_payment` updates a
  selected account or creates a new one when `create_new=1`; it treats bank
  account values as text so leading zeroes are retained.
  `landlord_settings_set_default_payment` makes exactly one account the active
  account. The active account is used by new tenant bills, payment reports,
  and tenant contract-signing payment instructions; inactive accounts remain
  available to the authorized landlord for later selection.
- The same two bill routes expose only the boolean
  `bank_account_cover_available` and display-safe
  `bank_account_cover_file_name`. The cover bytes are lazy-loaded through
  `tenant_payment_account_cover` after tenant authentication, and the cover
  route returns only a bounded image data URL plus file metadata. Private Drive
  IDs and raw Drive URLs never enter tenant payloads.
- `tenant_contract_auth_init` / `tenant_contract_invite_auth_init` return the
  signing session's `data.contract` with the complete active Workspace payment
  account fields required before signing: `bank_code`, `bank_name`,
  `bank_branch`, `bank_account`, `bank_account_name`, and `payment_note`.
  The account is treated as text so leading zeroes are preserved. A legacy
  contract-specific account is used only when no active Workspace account is
  available. The signing page displays the deposit plus first-month rent total
  beside this account; it does not accept a browser-supplied account.
- When an authorized landlord manually sends or re-sends a bill notification,
  the message includes `tenant_visible_note` when it is non-empty. Existing
  sent LINE messages are immutable and are not retroactively changed.
- `landlord_bill_apply_initial_rent_credit` is an explicit landlord-only
  correction for an already-created unpaid bill. It credits the bill's
  first-month rent plus management-fee components, preserves
  electricity／equipment／other charges, does not credit the two-month deposit,
  synchronizes the landlord and tenant bill views, and records the
  tenant-visible reason.

## Landlord revenue dashboard

| Route | Transport | Required authority | Purpose |
|---|---|---|---|
| `landlord_revenue_dashboard_init` | JSONP / bridge | Active Workspace landlord read access | Returns Workspace-scoped revenue KPIs, monthly receivable/collected/outstanding aggregates, payment-status distribution, overdue ratio/ageing, occupancy, contract-expiry distribution, property aggregates, and range metadata. Local candidate adds `annual_income` (all-history through as-of month, same Workspace/property/payment rules; each year includes `collected`, `recorded_months`, `allocated_bill_count`, `months`). Period KPIs and the 24-month range limit remain unchanged. It never returns raw bills, payments, tenant names, LINE IDs, notes, or bank data. |

- Required filters are `range` (`month`, `3m`, or `12m`) or an explicit
  `from_month`/`to_month` pair. `property_id` is optional and cannot expand the
  authenticated Workspace scope.
- Receivable uses valid canonical bills; collected uses confirmed payments first
  and a paid canonical-bill fallback when no payment rows exist. Outstanding is
  `max(receivable - collected, 0)` and collection rate is `null` when receivable
  is zero.
- Missing required reporting sheets fail closed with
  `REPORTING_SCHEMA_NOT_READY`.
- The legacy `kpis` envelope remains limited to `receivable`, `collected`,
  `outstanding`, and `collection_rate`. Additional visual aggregates are
  returned under `metrics`, `status_distribution`, `overdue_aging`,
  `monthly_status`, `occupancy`, and `contract_expiry` so existing consumers
  remain compatible.
- `metrics.overdue_ratio` is outstanding amount past the canonical due date
  divided by receivable; partial payments past due remain visible as partial in
  the status distribution but are included in overdue metrics.
- Room status is read from `V2_rooms`; an explicit room status takes priority
  over a conflicting active contract. Occupancy excludes inactive rooms from
  its rate denominator and reports unknown states separately.

### Native contract document response

The tenant signing session and landlord signing-review list return a complete
`terms_document`/`contract_document` view from the configured fixed Google Docs
template (`CMWEBS_CONTRACT_TEMPLATE_DOCUMENT_ID`). The server replaces the
template placeholders with canonical contract, room, property, landlord and
tenant fields; it does not generate a different standard contract when the
template is unavailable. Missing template configuration or unreadable template
content fails closed. On submission, the server copies the fixed template into
the private signing folder (`CMWEBS_CONTRACT_SIGNING_DRIVE_ROOT_FOLDER_ID`),
writes the tenant fields and signature image into that copy, promotes the
template's pending-signature evidence, and records the resulting document in
`V2_contract_signing_documents` and `tenant_signed_document_record_id`. The
tenant must read the document, complete required artifacts, draw a signature,
and submit consent; landlord review remains the activation boundary.

### Existing paid-settlement view synchronization

- No API route is added or renamed by paid-settlement view synchronization.
  The existing `landlord_payment_report_settle` and
  `landlord_bill_manual_settle` routes retain their public request and response
  envelopes.
- After either existing settlement path changes a canonical `V2_bills` row, it
  synchronizes that exact bill's `V2_tenant_bill_view` row from canonical bill
  truth. Tenant-home and landlord-tenant-list `latest_*` fields are selected
  from the latest scoped canonical bill for that tenant, so settling an older
  bill cannot regress a newer bill's summary.
- Outstanding totals are derived only from canonical unpaid, non-voided bills;
  paid, cancelled, and voided bills remain excluded.
- Worksheet row metadata is reserved as `__row_number`; a same-named sheet
  column cannot overwrite the internal numeric row index used by settlement
  view synchronization writes.
- A bill with a nonblank `workspace_id` must exactly match the authenticated
  Workspace. A blank-workspace legacy bill is compatible only when its nonblank
  `landlord_id` matches an authorized principal in that authenticated access
  context; the legacy fallback never bypasses Workspace or role authorization.
- If a post-write projection failure prevents the settlement flow from
  verifying a consistent canonical bill/payment pair, the existing route may
  return `SETTLEMENT_COMPENSATION_UNVERIFIED`. It makes no speculative repair
  write; the exceptional state remains available to existing audit handling for
  controlled follow-up.
- Once the canonical bill and payment writes have completed and been verified,
  a V1 compatibility sync, notification, audit-log, access-log, or final flush
  issue does not change the settlement result back to failure. The route returns
  `OK` with `data.post_commit_warnings` so the already-settled bill is not
  submitted a second time; the warning identifies the required follow-up.

### `tenant_payment_report_submit`

- Resolves the requesting tenant, active contract, room, workspace, and
  landlord context through the canonical tenant runtime resolver before reading
  the requested bill.
- The optional landlord/tenant-list compatibility view is non-authoritative for
  this submit path. A missing or malformed compatibility-view row does not
  reject an otherwise valid canonical tenant identity.
- A canonical identity failure is returned as that resolver's explicit error
  envelope. If the requested bill does not link to the same requesting
  identity, tenant, contract, room, and workspace, the route returns the
  existing `BILL_NOT_FOUND` error envelope.
- This preserves the existing route name, request fields, success response, and
  the existing validation and bill-status error contracts.

### Tenant bill rate presentation

- Bill totals and other monetary amounts continue to use whole Taiwan-dollar
  currency formatting.
- Per-unit electricity and equipment rates preserve stored fractional precision
  for display (for example, `NT$ 3.5`); integer rates remain unpadded (for
  example, `NT$ 3`). This display rule does not change the stored rate or the
  existing whole-dollar calculation of bill amounts.

## V2.1 native landlord signing-review candidate routes

These routes are local-candidate additions after the immutable Version 85
baseline above. They are not deployment evidence. The immutable baseline has
69 routes; with the contract, revenue-dashboard, and document-management
candidates the current source inventory has 83 JSONP routes.

| Route / POST action | Transport | Required authority | Purpose |
| --- | --- | --- | --- |
| `landlord_contract_signing_review_auth_init` | `doPost` | A LINE `id_token` verified server-side against `CMWEBS_LINE_LOGIN_CHANNEL_ID` | Starts a short-lived, one-time exchange for an HMAC-signed landlord review session. |
| `landlord_contract_signing_review_auth_status` | JSONP `v2_action` | The authentication exchange `request_id` and secret | Redeems the one-time authentication exchange; it never accepts a raw landlord LINE UID as a review credential. |
| `landlord_contract_signing_reviews_fetch` | `doPost` | `review_session_token` in the POST body, active Workspace membership, read policy | Creates a short-lived result exchange for submitted native-signing contracts in the session's Workspace; when `contract_id` is supplied, returns that same-Workspace contract version for read-only complete-contract/signature viewing, optionally constrained by `tenant_id`. |
| `landlord_contract_signing_reviews_fetch_status` | JSONP `v2_action` | The result exchange `request_id` and `poll_secret` | Redeems the one-time list result. The URL contains no review session token. |
| `landlord_contract_signing_review_update_submit` | `doPost` | `review_session_token` in the POST body, active Workspace membership, `contract_write` policy | Creates a short-lived result exchange for an approval or rejection of one in-Workspace submitted native-signing contract. Approval revalidates required stored artifacts and is serialized with `ScriptLock`. Renewal approval does not need the tenant's user row, and accepts a tenant row with a blank `workspace_id` (imported before Workspaces) only when the Workspace's own previous contract names that tenant; the row's `workspace_id` is left blank. |
| `landlord_contract_signing_review_update_status` | JSONP `v2_action` | The result exchange `request_id` and `poll_secret` | Redeems the one-time update result. The URL contains no review session token. |
| `landlord_contract_signing_reviews_init` / `landlord_contract_signing_review_update` | JSONP `v2_action` compatibility routes | None | Reject with `LANDLORD_REVIEW_POST_EXCHANGE_REQUIRED`; they no longer accept a review credential through a URL. |

- `review_session_token` is a short-lived HMAC-signed server credential. It is
  bound to the verified LINE subject, V2 user, membership, and Workspace; it
  is sent only in the `doPost` body. It must not be placed in a URL, replaced
  by a URL `line_user_id`, stored in the browser, or replaced by a
  client-supplied Workspace/user/member identifier.
- The JSONP result exchange carries only a one-time `request_id` and
  `poll_secret`; its cached result expires after 60 seconds and is removed on
  successful redemption.
- Candidate error contract (2026-10-02, not deployment evidence): when LINE's
  ID-token verifier returns HTTP 400 with the exact allowlisted description
  `IdToken expired.`, authentication is denied with `LINE_ID_TOKEN_EXPIRED`.
  Other provider errors remain `LINE_TOKEN_VERIFY_FAILED`; raw provider
  descriptions and credentials are never echoed. No session/principal is
  created on either failure. The tenant initial-meter UI offers manual LINE
  re-login and returns to the same tenant/contract; it never automatically
  replays a failed write or substitutes a decoded profile/raw LINE UID.
- The review update is idempotent only for the same already-final decision. An
  opposite decision after finalization returns an error and does not overwrite
  the audit record.
- These routes are native V2 signing-review routes only. They do not invoke the
  legacy signed-contract integration bridge or reinterpret
  `V2_contract_requests` rows as native signing submissions.

## V2.1 landlord Email OTP candidate POST actions

These routes are an approved local contract for the desktop landlord Email OTP
slice. This section is not deployment evidence. The dispatcher actions are
handled only through POST JSON body fields and return a controlled HTML bridge
envelope correlated by `request_id`. They are not `doGet` / JSONP
`v2Action` routes and do not change the validator's 83-route JSONP inventory.

| Route / POST action | Transport | Required authority | Request fields | Contracted response codes | Purpose |
| --- | --- | --- | --- | --- | --- |
| `landlord_email_verify_request` | `doPost` JSON body + controlled bridge | Current verified LINE landlord principal resolved server-side | `action`, `request_id`, verified LINE credential or Email session, `email` | `OK`, `INVALID_EMAIL`, `EMAIL_NOT_BOUND_TO_LINE_USER`, `EMAIL_DELIVERY_FAILED`, `RATE_LIMITED`, `AUTH_REQUIRED`, `WORKSPACE_FORBIDDEN`, `EMAIL_SESSION_MODULE_REQUIRED`, `WORKSPACE_MODULE_REQUIRED` | Start or resend Email verification for the currently logged-in landlord. |
| `landlord_email_verify_code` | `doPost` JSON body + controlled bridge | Current verified LINE landlord principal resolved server-side | `action`, `request_id`, verified LINE credential or Email session, `challenge_id`, `code` | `OK`, `INVALID_CHALLENGE`, `INVALID_CODE`, `CHALLENGE_CONSUMED`, `CHALLENGE_EXPIRED`, `CHALLENGE_LOCKED`, `AUTH_REQUIRED`, `WORKSPACE_FORBIDDEN`, `EMAIL_SESSION_MODULE_REQUIRED`, `WORKSPACE_MODULE_REQUIRED` | Verify the submitted Email code and write `email_verified_at`. |
| `landlord_email_login_request` | `doPost` JSON body + controlled bridge | Public desktop entry; server resolves the matching active landlord account | `action`, `request_id`, `email` | `OK`, `AUTH_REQUIRED`, `EMAIL_DELIVERY_FAILED`, `RATE_LIMITED` | Create or resend an Email OTP login challenge without revealing account existence. |
| `landlord_email_login_verify` | `doPost` JSON body + controlled bridge | Challenge-scoped verification only | `action`, `request_id`, `challenge_id`, `code` | `OK`, `AUTH_REQUIRED`, `INVALID_CHALLENGE`, `INVALID_CODE`, `CHALLENGE_CONSUMED`, `CHALLENGE_EXPIRED`, `CHALLENGE_LOCKED`, `WORKSPACE_FORBIDDEN` | Verify the submitted challenge code and mint an Email session bound to the server-resolved Workspace and role. |
| `landlord_email_session_status` | `doPost` JSON body + controlled bridge | Opaque Email session token resolved server-side | `action`, `request_id`, `landlord_session_token` | `OK`, `AUTH_REQUIRED`, `SESSION_REVOKED`, `SESSION_EXPIRED`, `WORKSPACE_FORBIDDEN`, `EMAIL_SESSION_MODULE_REQUIRED` | Re-validate the current Email session and return the active auth context. |
| `landlord_email_session_revoke` | `doPost` JSON body + controlled bridge | Opaque Email session token resolved server-side | `action`, `request_id`, `landlord_session_token` | `OK`, `AUTH_REQUIRED`, `SESSION_REVOKED`, `SESSION_EXPIRED`, `WORKSPACE_FORBIDDEN`, `EMAIL_SESSION_MODULE_REQUIRED` | Revoke the current Email session and require a new login. |

- All six Email auth actions are POST-only. `doGet` / JSONP routes stay
  compatible for existing flows but do not carry Email, OTP code, challenge ID,
  session token, `workspace_id`, or `role`.
- 2026-10-11 performance release v229: `landlord_email_session_status`
  validates the session once after required-field checks. It uses a fresh,
  request-local snapshot only (no shared auth sheet cache) and does not touch
  `last_seen_at` / `request_id` or persist expiry on a read. Expiry and revocation
  still reject access. `landlord_subscription_init` uses the same local-only
  read classification, retains live Core checks, and no longer invalidates the
  shared business-read cache. Missing auth sheets or read failures return a
  controlled bridge error (`AUTH_UNAVAILABLE` for status,
  `SUBSCRIPTION_UNAVAILABLE` for summary), without schema repair.
  Deployment evidence and authenticated measurements are recorded in
  `LANDLORD-READ-PERFORMANCE.md`. Session restore/room reads improved in the
  observed samples; overall performance acceptance failed because the homepage
  remains slow and one attempt timed out.
- The desktop request body cannot override the server-resolved `workspace_id`
  or `role`. Every protected landlord action must continue to resolve the
  active Workspace membership and authorization on the server.
- `resolveLandlordPrincipal_(request)` is the server-side dispatcher boundary
  for landlord principals. It accepts either the existing verified LINE
  identity for mobile-compatible requests or `landlord_session_token` for
  desktop Email sessions, then returns canonical user, Workspace, membership,
  role and principal values inside Apps Script only.
- The LINE-bound Email verification actions keep the existing LIFF
  `line_user_id` transport, but after server-side resolution the dispatcher
  forwards only the resolved canonical principal into the legacy `ByLineUid`
  helper.
- The first-phase landlord read routes `landlord_home`,
  `landlord_home_bootstrap`, `landlord_tenants`, `landlord_properties_init`,
  and `landlord_settings_init` may use the same POST bridge only when
  `response_mode=bridge` and `landlord_session_token` are present in the POST
  body. Missing or invalid Email sessions are rejected before any route handler
  is invoked, and these desktop bridge routes do not fall back to a client
  `line_user_id`.
- `landlord_email_login_request` and `landlord_email_login_verify` return the
  same outward account-discovery-safe `AUTH_REQUIRED` failure surface for
  unknown, inactive, and unverified accounts.
- The Email auth module publishes these fixed action names:

```text
landlord_email_verify_request
landlord_email_verify_code
landlord_email_login_request
landlord_email_login_verify
landlord_email_session_status
landlord_email_session_revoke
```

- The Email hash, OTP hash and session-token hash all use HMAC-SHA256 with the
  required Apps Script Property `CMWEBS_EMAIL_LOGIN_HASH_SECRET`. This document
  records the property name only; the secret value must never be printed,
  committed, or stored in browser code.
- `workspaceEnsureSchema_()` is the additive candidate migration boundary for
  this slice. It appends `email_verified_at` and `email_login_enabled` to
  `V2_users` when missing and ensures `V2_landlord_email_login_challenges` and
  `V2_landlord_email_sessions` with the fixed headers. It is idempotent: reruns
  must not duplicate headers, reorder existing columns, delete data, or rewrite
  existing rows.
- Release evidence boundary: real MailApp Email delivery, first landlord Email
  verification from an authenticated LINE account, authenticated desktop
  operation, browser viewport capture, and real-device UAT remain
  `HUMAN_REQUIRED` / `UNVERIFIED` until those exact checks are performed.

## V2.1 landlord-initiated contract candidate routes

These routes implement the approved flow for new vacant-room contracts and
landlord-initiated renewals. The date-correction action was deployed with the
existing Web App as immutable Apps Script Version 139; the existing Web App
URL was preserved and Version 138 is the rollback target. Public routing was
verified, while authenticated LINE/mobile contract interaction remains
`HUMAN_REQUIRED`.

| Route / POST action | Transport | Required authority | Purpose |
| --- | --- | --- | --- |
| `landlord_contract_initiated_init` | `doPost` exchange | Landlord review session, Workspace read policy | Lists the session Workspace's pending landlord-initiated contracts without exposing confirmation codes. |
| `landlord_contract_initiate_new` | `doPost` exchange | Landlord review session, Workspace `contract_write` policy | Creates a pending new-tenant contract, provisional tenant identity, one-time invite and short confirmation code; it does not activate a room. The simplified landlord entry sends `simple_flow=true` with `room_id`, `start_date`, `term_months`, `rent_amount` and `deposit_amount`; the server computes the inclusive `end_date` (`start + term - 1 day`) and fills omitted management/payment/electricity/equipment defaults from the selected room. When `initial_rent_paid=true`, it records the start month and rent snapshot so that month's rent is automatically credited on the first bill. |
| `landlord_contract_initiate_renewal` | `doPost` exchange | Landlord review session, Workspace `contract_write` policy | Creates a new `pending_landlord_review` renewal version linked by `previous_contract_id`; it does not overwrite, invite the tenant, or activate the predecessor. |
| `landlord_contract_initiate_renewal_direct` | `doPost` exchange | Landlord review session, Workspace `contract_write` policy | Creates an append-only renewal version from an active, expired, approved or completed predecessor (`tenant_user_id` falls back to the predecessor's `user_id`), records direct landlord confirmation, creates one signing invite immediately (every contract invite, new or reissued, is valid for 7 days), and moves the new version to `pending_tenant_signature`. After the ScriptLock is released it pushes the link, confirmation code and signing instructions to the tenant LINE (contract or same-Workspace tenant row, retry key = invite ID) and returns `line_notification` `{sent, code, message}`; delivery failure never undoes the invite. |
| `landlord_contract_renewal_draft_update` | `doPost` exchange | Landlord review session, Workspace `contract_write` policy | Updates dates, amounts, payment day, optional 30-day clause and optional `note` (at most 500 characters) of an unsigned `pending_landlord_review` renewal draft. When `note` is provided, the server replaces the current draft's version-bound supplemental condition in `terms_snapshot_json` and regenerates the full text; an empty `note` removes it. It rejects sent/signed versions, fails closed if the condition cannot appear before signing, and never changes the predecessor. |
| `landlord_contract_renewal_review_confirm` | `doPost` exchange | Landlord review session, Workspace `contract_write` policy | Re-reads the selected Workspace-scoped renewal draft under `ScriptLock`, records landlord review confirmation, and automatically sends the tenant renewal inquiry before recording `renewal_inquiry_status=sent`. |
| `landlord_contract_renewal_inquiry_send` | `doPost` exchange compatibility action | Landlord review session, Workspace `contract_write` policy | Retained for older clients; sends the reviewed renewal inquiry once and is idempotent after the inquiry is already sent. The new UI does not require a second click. |
| `landlord_contract_renewal_send` | `doPost` exchange compatibility action | Landlord review session, Workspace `contract_write` policy | Retained for older accepted records; the current tenant-intent path creates one signing invite and sends it automatically after `accepted`. |
| `landlord_contract_checkout_init` | `doPost` exchange | Landlord review session, Workspace read policy | Loads one same-Workspace predecessor contract, tenant, room, immutable original end date, and checkout eligibility for the landlord-only checkout page. |
| `landlord_contract_checkout_settlement_init` | `doPost` exchange | Landlord review session, Workspace read policy | Loads the selected move-out date, prior-month unpaid electricity/equipment components, contract rent/deposit/rates, and settlement period without appending a settlement. |
| `landlord_contract_checkout_settlement_preview` | `doPost` exchange | Landlord review session, Workspace read policy | Server-calculates the metered settlement or validates the manual quick-closeout amounts without writing a bill or settlement. |
| `landlord_contract_checkout_evidence_upload` | `doPost` exchange | Landlord review session, Workspace `contract_write` policy | Stores one `checkout_start_meter` or `checkout_end_meter` JPG/PNG through the existing private Drive document path; client landlord/Workspace identifiers are not authority. |
| `landlord_contract_checkout_complete` | `doPost` exchange | Landlord review session, Workspace `contract_write` policy | Supports the full metered flow or「手動快速結案」flow. Manual quick closeout requires no meter readings or photos and uses `manual_receivable_amount` and `manual_refund_amount` as the final server-validated settlement values; it appends one `V2_checkout_settlements` snapshot, then idempotently marks the predecessor `terminated`, vacates and clears room/tenant/view pointers, preserves original dates/content and sends no tenant LINE notification. |
| `landlord_contract_invite_cancel` | `doPost` exchange | Landlord review session, Workspace `contract_write` policy | Cancels an unclaimed invite and its pending contract. |
| `landlord_contract_invite_reissue` | `doPost` exchange | Landlord review session, Workspace `contract_write` policy | Invalidates the current unclaimed invite, appends a replacement invite, updates the contract pointer, and returns the new QR/link payload with the one-time confirmation code only in that response. After the ScriptLock is released it pushes the link, confirmation code and signing instructions to the tenant LINE (contract or same-Workspace tenant row, retry key = invite ID) and returns `line_notification` `{sent, code, message}`; delivery failure never undoes the invite. |
| `landlord_contract_initiated_status` | JSONP `v2_action` | One-time HMAC-bound request exchange | Redeems the POST result; the session token and confirmation code are not placed in the URL. |
| `tenant_contract_invite_auth_init` | `doPost` exchange | LINE `id_token`, invite ID, confirmation code and tenant data | Verifies the LINE identity, atomically claims a new-tenant or renewal invite once, and returns a short-lived invite signing session with mode-specific artifact requirements. |
| `tenant_contract_invite_auth_status` | JSONP `v2_action` | One-time HMAC-bound authentication exchange | Redeems the invite signing session result without exposing the session token in the URL. |
| `tenant_contract_invite_submit` | `doPost` exchange | Verified invite signing session, required artifacts and consent | Submits the new-tenant or renewal signing package for landlord review; it does not activate the contract. |

- New vacant-room initiation accepts blank tenant prefill data, but the tenant
  must provide a name and Taiwan mobile number before the invite can be claimed.
- New-tenant signing requires identity front, identity back and signature;
  renewal signing requires signature only.
- The direct renewal route is the short manual path for an existing or expired
  contract: the landlord confirms the new dates, amounts and optional 30-day
  clause on one page, then hands the generated invite link and confirmation
  code to the tenant. It records `renewal_inquiry_status=manual_direct` and
  does not send a separate tenant-consent inquiry.
- Checkout settlement uses the first day of the move-out month through the
  move-out date inclusively. A 9/1–9/7 checkout therefore has seven occupied
  days; current rent is prorated by calendar days, while current electricity and
  equipment fees use the meter difference. Only the immediately prior month's
  unpaid electricity and equipment components carry forward; prior rent,
  management fee and other fixed charges do not.
- Settlement snapshots are append-only in `V2_checkout_settlements`. The
  contract and existing `V2_bills` rows remain immutable. A positive deposit
  deduction requires a note and cannot exceed the contract deposit snapshot.
  Missing settlement fields fail closed with `CHECKOUT_SETTLEMENT_REQUIRED`.
  The manual quick-closeout mode is selected with `settlement_mode=manual`,
  does not require meter evidence, and validates `manual_refund_amount` against
  the deposit snapshot.
- Meter evidence uses the private `V2_contract_documents` Drive path with
  `checkout_start_meter` and `checkout_end_meter` document types. The two files
  must be stored, same-Workspace, same-contract records before checkout can
  complete. These POST actions do not change the 83-route JSONP inventory.
- The expiry scheduler uses the same append-only renewal object: at 60 days it
  prepares `pending_landlord_review` and records a landlord notification; at
  30 days it sends one reminder if the draft remains unconfirmed. It never
  creates the signing invite or mutates the predecessor automatically.
- Before review confirmation, the landlord may update dates, amounts, payment
  day, and whether the 30-day expiry non-renewal offer is included; the server
  regenerates the complete contract text and leaves the previous version
  unchanged.
- After review confirmation, the system automatically sends the tenant inquiry；
  房東確認後自動詢問房客。
  A tenant cannot create a renewal request through the legacy request route; the
  tenant can only accept or decline a reviewed inquiry. An accepted inquiry
  automatically creates one signing invite and sends its URL and one-time code
  through LINE; a declined inquiry records `checkout_status=pending` and
  `checkout_source=tenant_declined` for landlord checkout.
- Checkout fields are additive-only: `checkout_status`, `checkout_source`,
  `checkout_requested_at`, `checkout_completed_at`, `checkout_move_out_date`,
  `checkout_note`, `checkout_idempotency_key`, and `terminated_at`. Completing
  checkout never overwrites the original contract dates or `contract_content`;
  原合約日期與全文不會被覆寫，且不發送房客 LINE 通知。
- After an invite is created, the draft is immutable and a new correction
  renewal version is required.
- An authorized release must explicitly run
  `installContractExpiryRenewalDailyTrigger` once. It delegates to the
  idempotent internal installer and creates (but never
  deletes or replaces) the single daily `contractExpiryRenewalRunDaily_`
  trigger, targeted for the script's 09:00 hour.
- Landlord approval is the activation boundary. It activates the new tenant,
  contract, room pointers and compatibility views, or activates a renewal while
  archiving the predecessor as renewed. All write operations re-read scoped
  rows and use `ScriptLock`, except finalization which is called inside the
  existing review update lock to avoid nested lock acquisition.
- The one-time confirmation code is returned only in the immediate create or
  reissue response for on-site handoff. It is hashed in the invite sheet and
  never returned by the list route. The list route always joins the contract's
  current `invite_id`, so a landlord can retrieve the current QR/link after
  leaving the create page.

## Landlord contract document routes

These routes are the authenticated document-management surface used by the
landlord tenant-detail page. They are included in this local repair candidate
so the frontend does not call a route that is absent from the Apps Script
dispatcher.

| Route / POST action | Transport | Required authority | Purpose |
| --- | --- | --- | --- |
| `landlord_contract_documents_init` | JSONP / bridge | Bound landlord identity and owned contract scope | Lists the landlord's owned contracts and stored contract documents, optionally filtered by `contract_id` and `tenant_id`. |
| `landlord_contract_document_download` | JSONP / bridge | Bound landlord identity and owned document scope | Returns a scoped stored document download payload without exposing Drive identifiers. |
| `landlord_contract_document_upload` | JSON POST | Bound landlord identity and owned contract scope | Stores an idempotent JPG, PNG, or PDF landlord contract document in the configured private folder. |

## Landlord paper-contract backfill（房東紙本合約補登）

This is a landlord-only V2.1 POST action. It does not add a JSONP route, so the
 canonical `84`-route inventory above remains unchanged. The current Production
 release serves it from Apps Script Version 157 and the published `main` Pages
 build at merge commit `c72f921`.

| Route / POST action | Transport | Required authority | Purpose |
| --- | --- | --- | --- |
| `landlord_contract_paper_backfill` | JSON POST | Landlord review session with Workspace `contract_write` policy; server-side room, tenant, property and overlap scope | Records a paper-signed contract（紙本簽署合約）directly as an active or upcoming append-only contract. The signed paper contract file is required; identity front/back files are optional and can be uploaded later. It does not create a contract application, electronic invite, signing session, confirmation code, or LINE message. |

2026-10-01 correction published in Apps Script Version 198 / PR #185: the existing paper-backfill
action additionally accepts the desktop Email-session POST bridge with `input_json`
(serialized paper form and file payload), subject to the same Workspace
`contract_write` check and unchanged record/overlap validation. The existing
mobile verified-LINE JSON POST remains available. An older pending electronic
contract with a blank `contract_origin` is eligible for paper replacement only
when it has a linked pending invitation; the server checks that exact invitation
and the unbound tenant before it closes either record. This is not a delete API.
The existing `landlord_contract_documents_init`,
`landlord_contract_document_download`, and
`landlord_contract_document_upload` actions also accept the desktop Email-session
POST bridge, with server-resolved landlord identity, exact verified Workspace,
and `read`/`contract_write` permission respectively. Permissions derive from the
resolved server membership, not client claims. Listing, download, upload and
idempotency checks retain that Workspace; upload additionally requires an owned
contract and matching tenant. The optional scope is supplied by the dispatcher,
not a client document filter. Mobile LINE paths retain their existing authority.
No new action, Sheet column, credential, or LINE send is introduced.

- The server validates the Taiwan mobile number, dates, amounts, room vacancy,
  existing-tenant ownership, duplicate phone, and idempotency payload before any
  Sheet or private Drive write.
- Canonical `V2_users` has no `workspace_id` or `landlord_id` columns. After
  verifying the Workspace-owned tenant, room and replacement contract, backfill
  resolves the exact unique global tenant user through the stored tenant user ID.
  It rejects non-tenant roles, another active Workspace, inconsistent contract
  linkage, another tenant referencing the same identity, and binding evidence
  for replacement. Existing identities are reused, not duplicated; the POST
  never adds scope columns to the global identity table.
- Electronic replacements reject an invitation for another room or with any
  claim evidence before writes, whether the linked user already exists or needs
  recovery. An existing global identity does not bypass invitation eligibility.
- For a guarded `legacy_pending` replacement or an electronic replacement with
  an exact, pending, unclaimed invitation, an existing unbound tenant
  row whose linked `V2_users` row is missing is recovered by creating that
  tenant user with the existing user ID (or a new ID when the legacy row has no
  user ID). The original tenant ID is retained. This recovery still rejects any
  tenant or user with a LINE binding. Recovery additionally rejects an existing
  user ID outside the verified Workspace, inconsistent contract/tenant user IDs,
  and electronic invitations with another room or any claim evidence, before
  Sheet or Drive writes. It does not create an electronic invite or send LINE.
- The normal POST does not add Sheet headers or run migration. Missing required
  `V2_contracts` backfill headers returns `PAPER_BACKFILL_SCHEMA_NOT_READY` and
  requires a separately authorized additive migration before retrying.
- The release migration entry point is
  `runV2LandlordPaperContractBackfillProductionMigration`. It only appends the
  missing `paper_backfill_idempotency_key`, `paper_backfill_payload_hash`,
  `previous_contract_id`, `initial_rent_paid_month`, and
  `initial_rent_paid_amount` headers to the existing `V2_contracts` header row,
  is idempotent, and never creates a sheet or changes contract rows.
- The required contract file and optional identity files are stored through the
  private `V2_contract_documents` path. Existing legacy contract／identity URL
  fields are also returned as authenticated, read-only HTTPS document links so
  old room-onboarding files do not disappear from the tenant detail page.
  Responses contain document summaries only and never expose Drive file IDs or
  file bytes.
- The action appends the contract and, for a new paper tenant, the tenant/user
  rows; it updates room and compatibility-view pointers under the existing
  landlord contract `ScriptLock`. Existing contracts, bills and historical
  documents are not overwritten.
- An optional `supersede_contract_id` is accepted only for the same Workspace,
  room and tenant when the target is an unclaimed `landlord_initiated` contract
  in `pending_tenant_signature` or `awaiting_tenant_signature`. The target
  electronic contract row and its pending invite remain in the audit trail and
  are marked `cancelled`; the new paper row links back through
  `previous_contract_id`, activates the existing pending tenant account as
  `unbound`, and does not create a replacement electronic invite or send LINE.
  Claimed, completed, mismatched, or otherwise active contracts remain blocked.
- A legacy pending contract with the same Workspace, room and existing tenant,
  but blank `contract_origin` and `invite_id`, is also eligible when it has no
  LINE identity. The paper row reuses that tenant/user, closes the legacy
  pending row as `cancelled`, links through `previous_contract_id`, and keeps
  the operation LINE-free.
- A separate orphan-recovery form of `supersede_contract_id` is accepted only
  when the same-Workspace source contract has no matching `V2_tenants` row and
  no LINE identity. The source contract is retained and marked `cancelled`, an
  optional pending invite is also closed, and the new paper row links through
  `previous_contract_id`; a source contract with an existing tenant or LINE
  binding remains blocked.
- The simplified new-contract and paper-backfill forms accept the explicit
  `initial_rent_paid` flag. It is never inferred from the start date. When true,
  the server stores the start month and rent amount in `V2_contracts`; the first
  generated bill uses the existing `discount_amount` plus a tenant-visible
  explanation, and a fully credited zero-total bill is marked `paid`.
- A landlord tenant-detail document query with only `tenant_id` includes stored
  documents linked to that tenant's append-only contract lineage, including a
  prior `previous_contract_id` / `renewed_from_contract_id` source row whose
  document row predates the current tenant binding, plus valid HTTPS links from
  legacy contract rows in that same lineage. An explicit `contract_id` filter
  remains strict.

The landlord tenant-create initialization route also accepts the optional
`supersede_contract_id` query parameter so the paper form reads the selected
electronic contract directly, including explicit zero-valued fee fields.

## Repair-ticket actions

| Action | Transport | Required authority | Purpose |
| --- | --- | --- | --- |
| `tenant_repair_tickets_init` | Raw POST body / controlled HTML bridge | Verified tenant identity and active Workspace/room scope | Returns only the current tenant's own safe ticket projection. |
| `landlord_repair_tickets_init` | POST JSON body / controlled HTML bridge | Verified landlord/team membership and Workspace read permission | Returns complete room-scoped ticket history, including protected historical tenant/lease references. |
| `landlord_repair_ticket_update` | POST JSON body / controlled HTML bridge | Verified landlord/team membership and existing `message_write` permission | Appends a ticket event and updates only allowlisted current ticket fields without rewriting history. |

These actions are POST-only. Their `doGet` / JSONP action paths never read
credentials or browser identity fields and return `AUTH_METHOD_REQUIRED` through
the existing JSONP or HTML bridge envelope; undocumented query-string actions are not accepted.
`doPost` reads repair credentials only from the raw `postData.contents`: either
a JSON object or an `application/x-www-form-urlencoded` controlled-bridge body.
It does not merge `e.parameter` into a repair request. A repair action found
only in the query string, or a query token paired with a missing/unparseable
repair body, returns `AUTH_METHOD_REQUIRED`; a query token can never override
the body principal.

### Repair-ticket permission, error, and projection contract

- `tenant_repair_tickets_init` requires a raw POST body (JSON or the
  URL-encoded controlled-bridge form) containing either
  `tenant_session_token` verified
  by `verifyTenantLiffSessionToken_`, or an `id_token` verified by
  `tenantLiffSigningVerifyIdTokenClaims_`; its LINE subject is then resolved by
  `resolveCanonicalTenantRuntimeByLineUid_`. A bare `line_user_id` is never
  accepted. Missing body credentials return `AUTH_REQUIRED`; credential-bearing
  GET requests return `AUTH_METHOD_REQUIRED`; an unavailable verifier or
  canonical resolver returns `TENANT_REPAIR_AUTH_MODULE_REQUIRED`; verifier
  failures return their existing explicit auth errors. The derived
  `workspace_id`, `room_id`, and `tenant_id` filter the exact three-part scope
  before projection. Browser `tenant_id`, `room_id`, Workspace, and ticket
  fields are not authority inputs; a supplied mismatched tenant/room is
  rejected as `TENANT_ACCESS_DENIED` by the same dispatcher helper exercised by
  the test-only adapter.
- The frozen tenant field list retains `description` as a storage/projection
  shape key, but its response value is always the empty string: the canonical
  `V2_tenant_messages.message_body` is stored only for the protected landlord
  history and is never returned to a tenant. Tenant responses otherwise return
  only `repair_ticket_id`, `property_id`, `room_id`, `room_name_snapshot`,
  `category`, `title`, `priority`, `status`, `created_at`, `closed_at`, and the
  latest `public_note`; they never serialize historical tenant PII,
  `lease_id_snapshot`, raw internal events, `internal_note`, attachments, or
  attachment storage identifiers.
- `landlord_repair_tickets_init` accepts optional POST body `room_id` and
  `status` filters only and requires POST body `landlord_session_token`, resolved through
  `resolveLandlordPrincipal_` and the existing email-session implementation.
  A bare `line_user_id` is never accepted. Missing session returns
  `AUTH_REQUIRED`; credential-bearing GET requests return
  `AUTH_METHOD_REQUIRED`; an unavailable resolver returns
  `LANDLORD_REPAIR_AUTH_MODULE_REQUIRED`; existing session verification errors
  pass through. The verified `principal_line_user_id` is the only value passed
  to the Workspace proxy. Client Workspace and landlord identifiers are
  ignored, and only ticket rows whose `workspace_id` exactly matches the
  membership are returned. Workspace/membership failures return the existing
  proxy denial codes (such as `WORKSPACE_ACCESS_DENIED`); no cross-Workspace
  ticket existence is exposed.
- `landlord_repair_ticket_update` accepts `ticket_id` plus only `status`,
  `public_reply`, `responsibility_party`, `estimated_cost`, and `actual_cost`.
  It requires the same verified POST body `landlord_session_token` principal and existing
  `message_write` policy. All other fields, including
  `workspace_id`, landlord/tenant/lease identity, `internal_note`, attachments,
  and source-message fields are discarded before the update service. Missing ID,
  empty updates, invalid status, oversized public reply, out-of-scope or absent
  tickets return respectively `MISSING_REPAIR_TICKET_ID`,
  `INVALID_REPAIR_TICKET_UPDATE`, `INVALID_REPAIR_TICKET_STATUS`,
  `REPAIR_TICKET_REPLY_TOO_LONG`, or `REPAIR_TICKET_NOT_FOUND`.
- The landlord update event always records `actor_type=landlord` and uses the
  actual authenticated Workspace member's stable `access.user.user_id` as
  `actor_id`; only if unavailable does it fall back to that member's
  `access.line_user_id`. It never records the delegated member as the legacy
  primary-owner principal.
- The JSONP and HTML bridge envelopes remain the centralized dispatcher
  behavior for GET rejection; successful repair calls use POST JSON output or
  the existing HTML bridge response. `tenant_repair_tickets_init` is eligible for the existing
  read-only runtime snapshot because it contains only the tenant-safe
  projection. Neither landlord repair read/write actions nor any landlord write
  are added to that cache allowlist.

### Task 6 local release-boundary record

The verified implementation source candidate is commit
`3b12c617216040974700fa6b3238db2e9652f310` (`3b12c61`, `fix: preserve repair
feedback and strengthen privacy UI tests`). The separate Task 6 documentation
and release-verification record is commit
`73ad047ffde25ee636e197b37360b70e8fc8129f` (`73ad047`, `test: record repair
ticket release checks`), whose parent is the implementation source candidate.
The latter is a documentation/release-record commit, not the implementation
source. Local verification is not a deployment or a Production readiness claim.
The focused repair-ticket suite passed `26/26`.

2026-09-27 correction: the previously recorded full-suite failures in
`tests/landlord-post-read-snapshot.test.mjs` and
`tests/phase246-landlord-post-read-bridge.test.mjs` were caused by their isolated
test VM omitting the production `repairRouteRequestFromPostBody_` pre-dispatch
helper, not by a missing Production route. The harness now stubs that unrelated
pre-dispatch in the snapshot-specific test and loads the actual helper chain in
the bridge test; a regression asserts that landlord reads pass through while
repair POST actions remain intercepted. The current isolated candidate passes
`npm test` (`246/246`) and `npm run validate`; it makes no Apps Script or frontend
runtime change and is not deployment evidence.

`npm run validate` passed (`57` backend files parsed, `37` endpoint references
matched, static release-cache validation passed). The six required Apps Script
`node --check` commands passed for `V2_REPAIR_TICKETS.js`,
`V2_TENANT_MESSAGES.js`, `V2_LANDLORD_MANAGEMENT.js`,
`V2_WORKSPACE_LANDLORD_ACCESS.js`, `V2_RUNTIME_SNAPSHOT.js`, and `程式碼.js`.
`git diff --check` is required again after this documentation commit.

The three routes remain POST-only and server-authorized. No route is a waiver for
the following acceptance boundaries: authenticated landlord Email session,
authenticated tenant LIFF session, a real Tenant A to Tenant B room-transfer
scenario, the actual Apps Script sandbox bridge origin and live update feedback,
or an authorized Apps Script preview plus read-only backup/header/row-count
reconciliation. Each is `HUMAN_REQUIRED`; local fixtures and syntax checks do
not substitute for them. No deployment, migration apply, LINE notification,
Google Sheets write, or authenticated external-service action is part of this
candidate.

If the candidate must be rolled back, revert or disable the new repair API/UI
caller (including the tenant route or room-summary surface) while retaining all
append-only `V2_repair_tickets` and `V2_repair_events` rows and the legacy
`V2_tenant_messages` data. Do not delete or rewrite historical rows as part of
rollback; any data correction requires a separately authorized, audited action.

## Signed legacy contract integration webhook

| POST action | Module | Purpose |
| --- | --- | --- |
| `legacy_contract_signed_sync` | `V2_LEGACY_CONTRACT_SIGNED_SYNC.js` | Accepts only the legacy signed-contract integration's HMAC-authenticated JSON body, verifies its existing V1/V2 contract, tenant LINE UID, Workspace write access, and updates metadata on an existing V2 contract. |

- This is a `doPost` integration action, not a LIFF `v2_action`; the 69 JSONP
  route count does not change.
- `timestamp` remains in the body and `signature` is an HMAC-SHA256 of the raw
  body passed as a query parameter. The secret is read only from Script
  Property `CMWEBS_LEGACY_CONTRACT_SYNC_HMAC_SECRET`.
- The bridge does not create contracts or schema columns. A missing optional
  contract field returns `V2_CONTRACT_SYNC_SCHEMA_NOT_READY` before any write.
- Private document and identity metadata must never be included in tenant or
  general-message API responses.

## Version 102 payment-reconciliation candidate — 2026-08-12

This section records a local reconciliation candidate only. It is not the
canonical source, a deployment record, or authorization to change Production.

- `tenant_payment_report_init` uses the matching `V2_bills` row as the
  authoritative amount source. `V2_tenant_bill_view` is used only when the bill
  ID is absent from `V2_bills`; a stale view row with the same bill ID cannot
  override rent, fees, discount, or payable total from the master bill. Legacy
  fallback requires an exact tenant LINE UID match.
- `tenant_payment_report_submit` uses the same master-first bill selection and
  preserves the existing LINE identity, tenant, contract, room, Workspace,
  duplicate-report, paid-bill, and voided-bill checks. The amount recorded in a
  new payment report therefore matches the canonical payable total used by
  settlement.
- Relevant duplicate master bill IDs return `DUPLICATE_BILL_ID`. A master bill
  ID that exists only outside the resolved tenant／Workspace scope returns
  `BILL_ID_SCOPE_CONFLICT`; neither condition falls back to the derived view.
  Master rows from an older contract with a different bill ID are ignored and
  do not block the current tenant's payment-report page.
- `landlord_payment_reports_init` derives an effective report status from the
  matching `V2_bills` row. A legacy `pending`/`payment_reported` report whose
  bill is already `paid` is returned as `confirmed`, so it is excluded from
  pending-review counts without mutating either sheet.
- `landlord_payment_report_settle` rejects a report without `bill_id` before
  any settlement write and continues to require authorized landlord access and
  bill Workspace scope.

The route names and public request envelopes are unchanged. Any Production
release still requires a separate immutable-version, rollback, schema, and
authenticated runtime verification packet.

## 2026-09-09 Progressive landlord home

- Existing `landlord_home_bootstrap` GET and authenticated Email POST accept
  optional `section=home` (core dashboard only) or `section=actions` (existing
  four action modules only; no repeated dashboard scan). Omitted/unknown section
  preserves the combined response for existing clients.
- Workspace resolution, onboarding and read permission checks run for both
  sections. No new route, schema, credentials, or subscription behavior.
- POST resets the request-local snapshot before dispatch just like GET; only
  existing allowlisted read routes enable value reuse. Writes remain uncached.
  Timing logs contain action/read counts/duration, never payloads or identifiers.
- Home uses the protected bootstrap as its Email session validation rather than
  a redundant preceding session-status request. Backend verification is unchanged.


### Bank receipt existing-payment projection (2026-10-10)

`landlord_bank_receipts_init` recognizes a human-confirmed tenant payment on
an already matched paid bill through bill/report/payment identity, amount,
payer suffix and payment-date checks. It returns `settled` with existing
report/payment IDs without altering any receipt or financial row. Ambiguous
paid-bill evidence returns `paid_bill_review`; it cannot be submitted again or
reassigned through `landlord_bank_receipt_confirm` (`RECEIPT_ALREADY_SETTLED`
or `RECEIPT_REVIEW_REQUIRED`). No new route or Schema field.

### Bank receipt unique-amount auto-settlement (2026-10-10)

When `CMWEBS_BANK_EMAIL_INTAKE_CONFIG.auto_settle_unique_amount` is enabled,
the Gmail intake worker may create and settle a payment report only when the
amount has one eligible bill. Duplicate amounts are narrowed with historical
bank and payer suffix links; unresolved duplicates remain for
`landlord_bank_receipt_confirm`. A missing suffix does not block a unique
amount. This is an intake setting, not a new API route or Schema field.

## 2026-10-10 原生報修派工候選（未發布）

派工 route 由原 `程式碼.js` 的 repair POST dispatcher 接入，不接受 GET/query
credentials 或裸 UID。房東使用原 `landlord_session_token`；廠商使用 server
LINE provider 驗證的 `id_token`，`invitation_id` 只定位工單，不能單獨授權。
所有 mutation 提供 `request_id`（共用 auth bridge 實際為 `business_request_id`）
及目前 `expected_version`，body 的 Workspace/actor/role 不授權。

| action | 身份 | 責任 |
|---|---|---|
| `landlord_repair_dispatch_init` | 原房東/團隊 session | 原 ticket、派工狀態與 Workspace 合作對象 |
| `landlord_repair_partner_save` | owner/admin/manager | 公司/個人、多人 role、工種、物件順位、固定價設定/停用 |
| `landlord_repair_dispatch_update` | 原團隊 role | start/assign_self/invite/approve_quote/begin/finish/approve_extra/rework/accept/cancel |
| `landlord_repair_attachment_upload` | 授權施工/管理角色 | 私有 JPEG/PNG、≤3 MiB、冪等及版本核對 |
| `landlord_repair_attachment_download` | 原 Workspace 讀權限 | 私有圖片內容；每次重驗 membership/Workspace |
| `vendor_repair_identity_init` | LINE provider | 回傳自己的 LINE UID 供房東核對登記；不授權工單 |
| `vendor_repair_dispatch_init` | 已登記且啟用的廠商成員 | 只讀本邀請/派工的 allowlist，不含原房客/租約/原訊息/其他公司報價 |
| `vendor_repair_dispatch_update` | manager 或指定 executor | manager quote/decline/accept_invite；executor begin/finish；不能驗收/核准價格 |
| `vendor_repair_attachment_upload` | 指定 executor | 私有施工照片 |
| `vendor_repair_attachment_download` | 本公司啟用成員且原上傳者 | 只讀自己上傳的本工單照片 |

費用採整數 TWD。quote 生成不可變 revision；approve_quote 必須核准最新有效
quote_id 及目前啟用的 executor。固定價必須精確匹配 `fixed_work_kind`，保存
當時 agreement version/價格，後續改價不改已派價格。`finish` 需 note/actual_amount；
超額須 `approve_extra` 後才能 accept。舊 `landlord_repair_ticket_update` 不得
繞過已啟用派工的工單；房客/房東讀取相容五種 status projection。
`DISPATCH_RESULT_UNKNOWN` 不表示未提交，前端保留 guard 並讀回 exact request ID。

## V3 Core subscription adapter (candidate)

`landlord_subscription_init`: POST body only, `response_mode=bridge` supported.
Requires existing landlord Email session or provider-verified LINE ID token,
then resolves current Workspace and read permission. GET and raw UID rejected.
Frontend Company/Product/Workspace inputs never select the Core tenant.
Returns mode, subscription status, rooms_used/rooms_max, enabled and expiry;
no Core credential or raw Core error. There is no subscription/payment/link
mutation route. See [PLATFORM-CORE-SUBSCRIPTIONS.md](PLATFORM-CORE-SUBSCRIPTIONS.md).

## V3 verified commercial registration

Dispatcher is the current canonical `apps-script/程式碼.js`. All registration
actions require POST body; JSON and the existing iframe form bridge are supported.
GET `landlord_register_submit` and the new actions return `POST_REQUIRED`.
The previous claimed-UID registration function always denies access.

| Action | Verified evidence | Request fields |
| --- | --- | --- |
| `commercial_registration_email_request` | Email recipient challenge | `email` |
| `commercial_registration_email_verify` | One-use Email OTP, five attempts, ten minutes | `challenge_id`, `code`, `registration_json` |
| `commercial_registration_line` | LINE provider-verified ID token for the existing login channel | `id_token`, `registration_json` |
| `landlord_register_submit` (compatibility POST) | Same verified LINE token requirement | `id_token`, registration fields with explicit terms consent |

Registration JSON contains `landlord_name`, `phone`, `email`, `workspace_name`,
`terms_accepted:true`. Browser UID, roles and Workspace claims grant no authority.
An existing Email returns `ALREADY_REGISTERED` and the original login route.
LINE registration never enables Email login from a displayed Email alone.

The explicit editor operation `initializeCommercialRentalSchema` adds
`V3_landlord_registration_intents` and `V3_platform_core_member_provisioning`,
and ensures the existing rental schema and Core workspace-link headers. Reads
never initialize these tables. Durable registration intents reserve original
User/Workspace/Owner IDs so a fresh verified retry can finish a partial write.
Provisioning records use workspace_id/user_id/status/idempotency_key/attempted_at/
last_error_code/created_at/updated_at. Core calls and Email delivery run outside
ScriptLock. New workspace links start in `enforce` while pending; existing
`observe` links are preserved. Core timeout returns successful local registration
with `PROVISIONING_PENDING`, and the verified member may retry the same binding.
No first room or completed onboarding is required to reach the subscription page.

### V3 Commercial Billing POST bridge

`commercial_billing_init` verifies the original Email session or LINE ID token, rechecks active User/Workspace/member rows without requiring onboarding, retries stable Core provisioning, and returns a 15-minute login-bound CSRF token. No broker credential or assertion secret is returned.

`commercial_billing` accepts only `operation`, JSON `payload_json`, `idempotency_key` for writes and `csrf_token`. The generated Core contract is the operation/body/response authority. Mode operations cannot be submitted through the generic forwarder. `commercial_billing_retry_provisioning` requires the same verified login and CSRF. GET is rejected before tenant identity resolution; only the actual POST body may authenticate.

`commercial_billing_workspace_mode` accepts `target_workspace_id`, `mode`, `reason`, `idempotency_key` and CSRF. Core checks actual Super Admin authority and returns a scoped 60-second intent. The Sheet change stores `mode_intent_id`, `mode_applied_at`, `mode_audit_status`; late retries attest the persisted timely write and finish Core audit without repeating it. Network calls run outside ScriptLock. `MODE_AUDIT_PENDING` means the setting was saved but the audit needs retry. Explicit editor migration `initializeCommercialRentalSchema` appends these headers and preserves existing modes.

Private properties: `CMWEBS_PLATFORM_CORE_BILLING_BASE_URL`, `CMWEBS_PLATFORM_CORE_BROKER_CREDENTIAL`, `CMWEBS_PLATFORM_CORE_ASSERTION_KEY_ID`, `CMWEBS_PLATFORM_CORE_ASSERTION_SECRET` (32-byte base64url); existing environment/product and read-only properties stay separate. Issuer `https://cmwebs.com/rental`, audience `commercial-staging` or `commercial-production`. Exact UTF-8 body and assertion bytes are signed with a fresh one-use nonce for each attempt.

`commercial_billing_link_line` is an explicit self-link for a verified Email member: same-session CSRF, `link_confirmed`, and separately provider-verified `link_id_token` are required. It attaches LINE to the original User and membership/landlord compatibility rows, preserving Workspace/Core Company. It rejects an existing different LINE binding or a LINE already assigned to another User; Email equality never merges accounts. The original rental operational pages use LINE-backed context; the member center supports Email without onboarding. Network verification happens before lock; current active rows are rechecked inside it.

Commercial provisioning schema appends `workspace_display_name`: the first verified attempt fixes the name used with the stable Core idempotency key; a later rental rename cannot change that request body. Membership role is still freshly checked on each retry. New registration reserves uppercase UUID IDs to match existing rental Workspace normalization. Current-period room grants use the exported Core parser; explicit LIMITED/UNLIMITED/NONE is rechecked after lock, including onboarding's first-room path. No existing bulk room import entry was found; the shared guard checks any positive integer growth against canonical count for future batch callers.

## 2026-10-12 LIFF request compatibility candidate

The ordinary LINE request transport now carries a provider-verifiable credential.
The dispatcher resolves the principal before invoking normal route handlers;
authentication failures return the existing controlled `AUTH_REQUIRED` surface.
Email sessions retain the existing POST bridge. Credential-bound native exchange
polling and POST-only routes retain their separate protocols. No route or Schema
is added. This source change requires the staged release recorded in
`EXECUTION_RECORD.md`; a main merge alone does not deploy Apps Script.

The existing LINE POST consumers use the same verified-principal boundary.
Email verification uses the active Email session when available. Contract
document upload and renewal-intent requests carry the active credential while
preserving existing Workspace, role and contract authorization.

Tenant reads now require a verified LINE identity. Every remaining `tenant_*`
GET action (for example `tenant_binding_status`, `tenant_home`, `tenant_bills`,
`tenant_payment_report_init`, `tenant_payment_account_cover`,
`tenant_message_init`, `tenant_contract_init` and `tenant_contract_requests`)
resolves the principal from the verified `id_token` and returns `AUTH_REQUIRED`
without one. `test=1` keeps its existing test-tenant behaviour. Credential-bound
exchange polling and POST-only tenant routes are unchanged. No route or Schema
is added; Apps Script deployment is a separate approved release.

## Cloudflare read API scaffold (C0; local only)

`GET /health` returns `{ success: true, data: { service:
"cmwebs-read-api", database: "ready" } }` only after a read-only D1 probe.
Missing/failing D1 returns 503 `READ_REPLICA_UNAVAILABLE`; unsupported health
methods return 405 with `Allow: GET`; other paths return 404. All responses
use `Cache-Control: no-store`. No operational read or sync endpoint is enabled
and no Cloudflare deployment is performed by C0.

## Read replica synchronization candidate (C1)

`POST /sync` accepts only the tables/fields in `cloudflare/read-api/schema.json`.
It authenticates exact UTF-8 body bytes with timestamp, nonce and HMAC-SHA256
headers before any write. Requests are limited to 500 rows and 1 MiB. Snapshot
metadata identifies all batches, row count, source version and whole-manifest
hash. Live projections change atomically only after every batch is present and
the manifest matches. Older source versions, replayed nonces and conflicting
batch metadata are rejected. Session revocation alone permits a one-batch patch
that preserves other sessions. Responses expose completion state, never rows.

The existing Apps Script GET/POST dispatcher observes successful writes without
changing their response envelopes. An explicit route policy invalidates table
dependencies; unknown successful routes conservatively queue all tables. Email
revocation updates the authoritative Sheet first and immediately pushes a
session patch. A failed patch reports `READ_REPLICA_REVOCATION_PENDING` and
retains dirty work. C3 must enforce its authentication freshness requirements
before operational read routes can be enabled. No synchronization configuration
or trigger is automatically installed by this source change.

See `READ-REPLICA-SYNC.md` for payload, failure codes, release and rollback gates.

## Explicit read summaries and C2 candidate routes

`landlord_home_bootstrap` with `section=actions&read_view=summary` keeps existing
block summaries and item IDs/statuses; `landlord_tenants` with `read_view=summary`
omits contract history. Both verified LINE GET and active Email POST forward the
view. Default/detail calls retain their original full Apps Script responses.
Only the home action and tenant-list callers opt in; snapshot keys and monetary
calculations remain unchanged. Owner approval: `READ-PARITY-DECISION.md`.

The candidate has six GET paths: `/v1/home`, `/v1/revenue`, `/v1/tenants`,
`/v1/rooms`, `/v1/arrears`, `/v1/properties`. Actions/tenants require the explicit
summary. Query parameters cannot supply identity or Workspace; duplicate/unknown
parameters and writes fail before reader IO. Production currently returns503
`READ_AUTH_NOT_READY` on these paths until C3 authorization and a scoped D1
loader are accepted. Fixture access exists only in the test entry point.

Date cells retain type metadata and source row order. Sync strictly validates
both, masked bank suffixes and source-derived room-bridge capability. Rooms with
unsupported/missing bridge capability return503 `READ_DEPENDENCY_UNSUPPORTED`
for GAS fallback rather than an incorrect unbound response. See
`READ-API-PARITY.md` for exact options, additive schema, local parity, measured
latency, publication and rollback. No C2 operational endpoint is deployed yet.

## C3 authorization candidate — not published

The six read routes accept only `Authorization: LIFF <id_token>` or
`Authorization: Session <token>`. LINE claims come from the provider; positive
claim cache is bounded by five minutes and actual expiry. Email HMAC matches
the canonical GAS `session:` prefix. Primary D1 rechecks the session, user,
Workspace, membership, role and principals on every request. Duplicate identity
aliases and ambiguous memberships cannot select another actor's permissions.
All operational queries are scoped before data enters the calculator; a legacy
child cannot inherit access through a parent explicitly assigned elsewhere.

Owner-approved amendment: `READ-AUTHORITY-DECISION.md`. Internal JSON POST action
`read_replica_authorize` uses the existing Web App deployment and existing sync
HMAC key, with distinct request/response domains. Its strict envelope is
`{action,timestamp,nonce,payload,signature}`. `payload` is an exact JSON string
with `{protocol,credential,credential_digest,route}`. No identity or Workspace
parameter is accepted. Request age is at most15 seconds, nonce replay is
rejected, and a response expires five seconds after issuance and is bound to
the nonce, credential digest and read route. It returns only a signed
authorization fingerprint and a pending-sync boolean, never operational rows.
Authoritative authorization is uncached and uses a request-local Sheet snapshot;
the action cannot create schema, touch session metadata or mark replica dirty.

Worker obtains this confirmation for every attempted read. Fingerprint mismatch,
authority failure, pending source markers, incomplete D1 snapshots or snapshots
older than26 hours return a sanitized failure for GAS fallback. The26-hour
bound is a daily-reconciliation guard, not a proof that an unseen write arrived.
The authority check handles undelivered access/revocation changes; pending flags
and C4's two-minute guard cover known operational writes. It cannot independently
prove that a manual Sheet edit has synchronized.

Bindings: `READ_AUTHORITY_URL` is the original GAS `/exec` URL;
`LINE_LOGIN_CHANNEL_ID` is the verified login channel. The existing sync Secret
is reused with domain separation; `EMAIL_SESSION_HMAC_SECRET` matches the
existing Email HMAC property. Values are never printed or committed. Missing
authority/channel/sync configuration keeps the production dispatcher closed.
CORS allows only `https://cmwebssaas-sudo.github.io`; all responses are no-store.
No formal binding, deployment or read flag has been changed by this candidate.

### C4 centralized browser read selection

Only `frontend-release.js` defines `CMWEBS_READ_API_URL` and six
`CMWEBS_READ_PATH` flags. Default/missing flags are off. Existing six page
wrappers use `CMWebsLandlordApi.request` for LINE and Email. Worker credentials
are only Authorization headers, never URL/telemetry parameters; writes stay GAS.
The on deadline is3000ms including decoding/shape validation, followed by GAS
fallback. Successful shared API, bridge and legacy LIFF JSONP writes protect
subsequent reads for120000ms across navigation. Existing snapshot keys remain.

Shadow renders GAS only. C5 sends `X-CMWebs-Read-Mode: shadow` on reads;
the Worker records actual attempts and exposes `X-CMWebs-Shadow-Receipt`.
`POST /v1/shadow-report` accepts only JSON
`{route,variant,release,outcome,paths,clock_paths,receipt,elapsed_ms,headers_ms}`.
Current provider/D1/GAS authority is verified again. Compared reports require a
same-actor/scope/epoch/release/route/section completed200 receipt within five
minutes, consumed atomically with metadata inserts and rate enforcement.
Worker errors use null receipt/timings and empty paths. CORS remains exact Pages
origin;24KiB/one-second body bounds and3000ms timing bounds apply. No values,
raw IDs/dynamic keys or credential body are sent. Ordinary paths remain exact;
only owner-approved canonical ISO generation-clock differences at most60s use
`clock_paths`. They are separately visible and never exempt source-row clocks.

C5 metadata uses immutable migration0004 and private server-derived keyed hashes.
Missing/invalid observation epoch/release/start keeps the receiver closed.
Read-only private exports require real seven-day coverage and matched attempts;
zero rows, missing reports or partial-day failures cannot establish acceptance.
Current endpoint is blank and flags off. See `READ-SHADOW.md`,
`READ-CLOCK-DECISION.md` and `READ-ROUTING.md` for retained gates and rollback.

C6 binds telemetry `release` to generated `CMWEBS_READ_COMPARISON_VERSION` and
bundled Worker source identity. `CMWEBS_RELEASE_VERSION` remains the independently
advanced asset cache tag. `READ_SHADOW_RELEASE` must match the comparison manifest;
stale identity closes shadow reads/reports. Pure flag/cache publication preserves
unchanged comparison identity/epoch; substantive included source/config changes
invalidate it. No financial API response or original GAS URL changes.

# Synthetic Execution API trial (not a formal dispatcher route)

The C3 feasibility candidate's separate thin API executable and fixed library
use `authorizeTrial(request, operation)` with exactly two positional arguments.
`compatibility` returns a fixed boolean after actual caller/project and canonical
MAC validation, before authority IO. `authority` preserves the original signed
`read_replica_authorize` result through a fixed readonly grid facade. Neither is
registered in the formal Code dispatcher or enabled frontend environment.
See `READ-EXECUTION-TRIAL.md` for scope, bounded execution and rollback gates.

## 2026-10-20 Shadow sampling metadata (undeployed)

Existing read/report routes are unchanged. After current provider identity and
D1 access resolve, shadow attempt metadata stores server-verified line/email
kind; clients cannot supply it. Operator-only timing exports add this enum,
server attempt timestamp and the existing opaque receipt for approved sample
coverage. Migration0006 is additive; historical rows remain unknown. No new
public API, sensitive value or formal Sheet write. See READ-SHADOW.md.

## 2026-11-03 Worker internal route for V3 LINE channels

`POST /internal/line-channels` on the read Worker is an internal route, not a
browser route. Apps Script must check Workspace, role and permission, then sign
the request with `LINE_REGISTRY_SIGNING_SECRET`. Actions: `upsert`, `set_status`
and `get`. Responses return public fields and `has_secrets`, never secret values.
The route returns `LINE_CHANNEL_NOT_CONFIGURED` until both Worker secrets exist.
Not deployed; no Apps Script caller exists yet. See `docs/V3-BYO-LINE-OA-SPEC.md`.

`POST /internal/line-send` on the same Worker sends one LINE push with the
Workspace's own channel. Apps Script checks the recipient binding first and signs
the request. The channel must be `active`; otherwise it returns
`LINE_CHANNEL_NOT_ACTIVE`, and LINE is not called. The HTTP status mirrors LINE.
Only Workspaces in `CMWEBS_LINE_WORKER_WORKSPACES` use this route. Not deployed.

## 2026-11-04 V3 multi-channel LINE login (stage 4A, undeployed)

No route is added or renamed. `POST /internal/line-channels` gains the action
`find_login_channel` with `line_login_channel_id`; it returns the same public
fields as `get`.

An ID token's channel decides access. Tokens from the existing channel work as
before. A token from a landlord's own channel is accepted only while its
registry row is `active` and its Workspace is in `CMWEBS_LINE_WORKER_WORKSPACES`;
it then opens only that Workspace. A Workspace in that list refuses tokens from
the existing channel. Denials:

- `WORKSPACE_FORBIDDEN`: the token's channel does not match the Workspace.
- `LINE_CHANNEL_TENANT_NOT_READY`: tenant actions do not accept tokens from a
  landlord's own channel until tenant binding is split by channel.

Apps Script caches the registry answer for five minutes (one minute when not
active). The read Worker checks D1 on each request. See
`docs/V3-BYO-LINE-OA-SPEC.md` section 4.3.

## 2026-11-06 V3 tenant routes by LINE channel (stage 4B, undeployed)

No route is added or renamed. Tenant actions now accept a token from a
landlord's own channel, with the same registry and allowlist checks as 4A. The
change applies to `tenant_*` GET reads and submits, the POST
`tenant_contract_renewal_intent`, `tenant_contract_auth_init`,
`tenant_contract_invite_auth_init` and the ID-token path of
`tenant_repair_tickets_init`.

- Every `V2_tenants` row bound to the LINE account must belong to the token's
  channel. A landlord's own channel covers its Workspace only. The existing
  channel covers every Workspace not in `CMWEBS_LINE_WORKER_WORKSPACES`; a row
  with no `workspace_id` counts as the existing channel. Otherwise the request
  stops before any tenant lookup with `LINE_CHANNEL_TENANT_CONFLICT`.
- `tenant_bind_submit` matches the phone number only against tenant rows in the
  token's channel.
- An invite whose Workspace is outside the token's channel returns
  `INVITE_NOT_FOUND` and is not claimed.
- `test=1` tenant requests, `vendor_repair_*` POST actions and other
  non-landlord, non-tenant actions still return `LINE_CHANNEL_TENANT_NOT_READY`
  for an own-channel token.
- While the allowlist is empty, a token from any channel other than the existing
  one is refused without a registry read, no extra sheet read happens, and every
  response for the existing channel is unchanged.

Tenant links in notifications and in the `tenant_liff_url` and invite URL
fields come from `lineTenantLiffUrl_`. Workspaces outside the allowlist keep
`https://liff.line.me/2010314940-iJB1D6sN`. A Workspace in the allowlist gets
`https://liff.line.me/<its LIFF ID>/tenant-bind.html` (invites:
`/tenant-contract.html?invite_id=…`), read with the registry `get` action and
cached for five minutes. When the registry has no active LIFF app the link is
empty rather than pointing at another LIFF app.
The existing tenant LIFF app's endpoint is `tenant-bind.html`, so an invite
link without a page path (`…iJB1D6sN?invite_id=…`) opens the bind page first.
After LINE login, before the binding check, `tenant-bind.html` reads
`invite_id` from the query or from `liff.state` and replaces itself with
`tenant-contract.html?invite_id=…`. Without this step an already-bound tenant
was sent to the tenant home and never saw the contract.
The read Worker's generated calculator takes `lineTenantLiffUrl_` as a runtime
adapter that returns the existing link. Its `/v1/home` summary drops invite
links, so no Worker response changes.

## Landlord assistant (Worker)

`POST /v1/assistant` on the read Worker. Body `{question, catalog:[{id,title,keywords}]}`:
question at most 200 characters, at most 80 catalog items, ids `[a-z0-9_]`.
Credential is the same `LIFF` or `Session` Authorization header as reads, verified
against the D1 replica. Only Workspaces in `ASSISTANT_AI_WORKSPACES` are served
(`403 ASSISTANT_NOT_ENABLED` otherwise). The Worker forwards to the AI-00 bridge
through the `ASSISTANT_BRIDGE` Workers VPC binding with the `CMWEBS_ASSISTANT_TOKEN`
secret. Response `{success,data:{id,reply}}`; any id outside the sent catalog
becomes `none`. Failures: `ASSISTANT_BUSY`, `ASSISTANT_UNAVAILABLE`,
`ASSISTANT_NOT_READY` (503). Questions and answers are not logged; the log line
is `ASSISTANT {status, kind, ms}`. CORS is the exact Pages origin, POST only.

Function answers. The model reply is capped at 200 characters. A reply that only
repeats the question (ignoring spaces and punctuation) becomes `''`.

Data intents (stage 2, read only). The Worker appends three catalog items to the
client catalog before calling the bridge, so the bridge still sees only
`{question, catalog}` and never landlord data. Client catalogs may not use ids
starting with `ask_` and may hold at most 77 items. When the model picks one:

| intent id | question | `data.id` returned |
| --- | --- | --- |
| `ask_room_payment` | has room X paid, last 3 months, newest first, plus contract end | `reminder` |
| `ask_unpaid_list` | unpaid bills with total, up to 15 lines | `reminder` |
| `ask_contract_expiry` | current contracts ending within 60 days or already ended, with renewal waiting on the tenant or not | `renewal` |

The Worker checks replica freshness, loads the Workspace-scoped dataset once and
answers from the generated read calculator (`getWorkspaceLandlordPaymentCalendarNativeByLineUid_`,
`...ArrearsNative...`, `...TenantsNative...`). The room is matched by code from the
question, never by the model. The model reply text is ignored. The response is
`{success:true,data:{id,reply,kind:'data'}}` with a reply up to 1500 characters
containing only room, property, tenant name, month, amount, date and status.
A stale or unsynced replica answers `資料正在同步，請稍後再問一次。` with status 200.

The AI-00 bridge (`ai-bridge/cmwebs_assistant_bridge.py`, user unit
`cmwebs-assistant-bridge.service`) listens on 127.0.0.1:18760, checks the bearer
token, asks the AI-01 Ollama model once at a time (20s), and returns only a catalog id.

## 2026-11-12 V3 per-channel LINE webhook (stage 5, undeployed)

`POST /line/webhook/<webhook_key>` on the read Worker receives LINE webhooks for a
landlord's own channel. `webhook_key` is the 32-hex value from `line_channels`;
it only picks the channel and is not a secret.

- The Worker checks `x-line-signature` over the raw body with that channel's
  secret. A bad signature returns 401; an unknown key, or a channel that is not
  `verifying` or `active`, returns 404.
- Once the channel's `bot_user_id` is recorded, the body's `destination` must
  match it (400 otherwise).
- An empty `events` list (the console's Verify button) and any event for a
  `verifying` channel return 200 without forwarding.
- Each `webhookEventId` is forwarded once. Only a successful forward counts as a
  duplicate, so a manual redelivery of a failed event is forwarded again.
- The Worker answers LINE first, then posts to `APPS_SCRIPT_WEBHOOK_URL` with one
  retry. LINE does not redeliver after a 200, so an event whose forward fails
  twice is lost; only its `failed` status row (no content) remains.
- Returns 503 `LINE_WEBHOOK_NOT_CONFIGURED` without both registry secrets, and for
  events of an `active` channel while `APPS_SCRIPT_WEBHOOK_URL` is unset. Setup
  tests for a `verifying` channel still answer 200, so the wizard can verify a
  channel before forwarding is turned on.

Apps Script receives the forward as the JSON action `line_worker_webhook` with
`timestamp`, `nonce`, `payload` and `signature` (hex HMAC-SHA256 of
`cmwebs-line-webhook-v1\n<timestamp>\n<nonce>\n<payload>` with
`LINE_REGISTRY_SIGNING_SECRET`). It refuses stale (over five minutes), replayed
or unsigned requests, and Workspaces not in `CMWEBS_LINE_WORKER_WORKSPACES`
(`LINE_WEBHOOK_WORKSPACE_NOT_ENABLED`). Events match only tenants of the verified
Workspace. The existing channel's webhook (no action, `handleLineWebhook_`) is
unchanged. See `docs/V3-BYO-LINE-OA-SPEC.md` section 4.4.

## 2026-11-12 V3 landlord LINE setup wizard (stage 6, undeployed)

New page `landlord-line-setup.html`. It posts through the existing landlord
bridge (`requestProtected`), so channel secrets never appear in a URL.

Apps Script POST actions (Email session or verified LINE ID token; the caller
must be the Workspace `owner`, and the Workspace must be listed in the Script
Property `CMWEBS_LINE_SETUP_WORKSPACES`, otherwise `LINE_SETUP_OWNER_REQUIRED` or
`LINE_SETUP_NOT_ENABLED`):

| Action | Effect |
| --- | --- |
| `landlord_line_setup_status` | Public registry fields, or `null` before the first save |
| `landlord_line_setup_save` | Five channel fields → Worker `prepare_liff`, then `upsert` (status `draft`) |
| `landlord_line_setup_verify` | Moves `draft` to `verifying`, then Worker `verify` |
| `landlord_line_setup_webhook` | Worker `set_webhook`; `replace_existing=true` is required to replace another URL |
| `landlord_line_setup_webhook_restore` | Worker `restore_webhook`: puts the replaced URL back |
| `landlord_line_setup_provider_link` | One-time 10-minute link `https://liff.line.me/<LIFF ID>/landlord-line-setup.html?setup_code=…` |
| `line_setup_provider_check` | From that link on the phone: `setup_code` + `id_token` → Worker `check_provider` |
| `landlord_line_setup_activate` | Worker `set_status` `active`; clears the cached login-channel and LIFF lookups |

Save, webhook and activate write a Workspace operation audit row without secret
values.

`POST /internal/line-channels` gains these actions (signed as before):

- `prepare_liff` (`workspace_id`, `line_login_channel_id`, `line_login_channel_secret`): issues a
  short-lived Login-channel token, reuses the channel's LIFF app whose endpoint
  starts with the Pages root or creates one, and sets its endpoint to
  `…/cmwebs-liff/?cmwebs_liff=<LIFF ID>`. Returns `liff_id`; stores nothing.
- `verify` (`workspace_id`): read-only checks `token`, `login`, `liff`, `webhook`,
  `provider`; records the OA's `bot_user_id`; returns the current and expected
  webhook URLs and the OA's basic ID.
- `set_webhook` (`workspace_id`, `replace_existing` boolean): channel must be
  `verifying`. Refuses with `LINE_WEBHOOK_REPLACE_CONFIRM_REQUIRED` when another
  URL is set and the flag is false. Keeps the first replaced URL in
  `previous_webhook_endpoint`, sets `/line/webhook/<webhook_key>` and runs LINE's
  webhook test. A passing test sets `webhook_verified_at`.
- `check_provider` (`workspace_id`, `id_token`): verifies the ID token against the
  channel's Login channel, then asks the OA for that user's profile. Found sets
  `provider_checked_at`; not found returns `provider_match: false`.
- `restore_webhook` (`workspace_id`): puts `previous_webhook_endpoint` back and
  clears `webhook_verified_at`. With no saved URL it returns `restored: false`;
  the landlord then turns webhooks off in the LINE console.
- `prepare_liff` reuses only an app whose endpoint is the Pages root or its own
  `?cmwebs_liff=` URL; other apps on the channel are never changed. `prepare_liff`
  and `upsert` refuse the existing CMWebs Login channel (`LINE_LOGIN_CHANNEL_ID`) for every Workspace except `LINE_LOGIN_HOME_WORKSPACE`
  with `LINE_CHANNEL_RESERVED`.
- `set_webhook` refuses with `LINE_WEBHOOK_PROTECTED`, even when confirmed, if the
  current URL is an Apps Script Web App (the existing channel's webhook).
- `set_status` to `active` now requires `bot_user_id`, `webhook_verified_at` and
  `provider_checked_at` (`LINE_CHANNEL_NOT_VERIFIED` otherwise).
- `upsert` clears the three verification fields; it keeps
  `previous_webhook_endpoint` only when the Messaging channel is unchanged.

## 2026-11-12 V3 rich menus for a landlord's own channel (stage 6, undeployed)

Apps Script owner actions (same checks as the setup wizard):
`landlord_line_setup_menu_status`, `landlord_line_setup_menu_publish` (`palette`:
`forest`, `ocean`, `terracotta` or `charcoal`), `landlord_line_setup_menu_default`
(`enabled` `true`/`false`) and `landlord_line_setup_menu_restore`. The phone link
also accepts `line_setup_menu_preview` (`setup_code`, `id_token`, `menu`
`landlord`/`tenant`/`none`), which changes only the opener's own menu.

Landlord GET actions verified with a token from a landlord's own channel also
link that person's menu once every six hours: `landlord` for members of that
Workspace, `none` otherwise. Tokens from the existing channel touch menus only for the home Workspace of 修改單 D (below).

`POST /internal/line-channels` gains (channel `active` unless noted):

- `menu_status`: palette, template, default on/off; also for `verifying` and
  `suspended`.
- `publish_menus` (`palette`): fetches the two images from Pages and checks their
  SHA-256, creates the two tabs of the one menu (`房客服務` and `房東管理`; each has
  two `richmenuswitch` tab areas and six links to the landlord's LIFF), points the
  aliases `cmwebs-tenant` and `cmwebs-landlord` at them, relinks tracked users,
  moves the default if it was on, then deletes the old pair. It does not set the
  default.
- `link_menu` (`line_user_id`, `menu`) and `preview_menu` (`id_token`, `menu`).
- `set_default_menu` (`enabled`): on keeps a default the landlord had set by API
  in `previous_default_menu_id`; off restores it, or clears CMWebs's default so
  the OA Manager menu shows again. A `suspended` channel can only switch it off.
- `restore_menus`: switches the default off, bulk-unlinks every tracked user,
  deletes both aliases and both CMWebs menus and removes the records; also for `verifying` and
  `suspended`.

Tab taps send a postback whose data starts with `cmwebs-tab:`; the Worker drops
those events instead of forwarding them as messages.

`line_setup_provider_check` also returns `channel_active`; the phone page offers
the menu preview only when it is true.

## 2026-11-12 W000001 moves onto its own OA (修改單 D, undeployed)

W000001 registers the existing CMWebs Login channel (`2010314940`) as its own
Login channel and 森の苑's Messaging API channel (same provider) as its OA.

- Worker var `LINE_LOGIN_HOME_WORKSPACE` (`W000001`) names the only Workspace
  that may use `LINE_LOGIN_CHANNEL_ID` in `prepare_liff` and `upsert`; every
  other Workspace still gets `LINE_CHANNEL_RESERVED`. `prepare_liff` now also
  takes `workspace_id`.
- Apps Script `lineLegacyHomeWorkspace_()` reads the registry row of the
  existing Login channel (`find_login_channel`). While that row is `active` and
  its Workspace is in `CMWEBS_LINE_WORKER_WORKSPACES`, tokens from the existing
  channel keep opening that Workspace (`lineRequestChannelDenied_`), so every old
  LIFF link and the @cmwebs menu keep working. The answer is cached for six
  hours under `v3_line_legacy_home` and used when the registry cannot answer.
  With no Workspace on the list nothing is read.
- Landlord GET actions with an existing-channel token link the landlord menu on
  the home Workspace's OA for that Workspace's own members only; nobody else is
  touched.
- The Worker read path needs no change: `workspaceOnOwnChannel` ignores a row
  whose Login channel is the existing one.
- Rollback: removing W000001 from `CMWEBS_LINE_WORKER_WORKSPACES` sends through
  @cmwebs again and keeps every login. Forwarded 森の苑 webhooks are then
  refused, so also restore the webhook or suspend the row.

Read-only move check: Apps Script owner action `landlord_line_setup_audience`
(same checks as the wizard) collects the Workspace's current tenants' LINE IDs and
active members' LINE IDs, and calls the Worker `audience_check`
(`workspace_id`, `line_user_ids` up to 40, channel `verifying`, `active` or
`suspended`) in batches. The Worker asks LINE's profile API (404 = not a friend)
and the message quota and consumption. The answer has counts only:
`tenants`/`team` `{total, friends, not_friends, unknown}`, `former_tenants`
(bound tenants whose account status is not active; not checked),
`shared_with_other_workspaces`, `quota_type`, `quota_limit`, `quota_used`.

Rich menu format v2 (owner, 2026-11-12, replaces the v1 card style): 2500×1686;
two 1250×300 tabs; 3×2 buttons of 833/833/834 × 693; menus are created with
`selected: true`. The look is ported from the Libenest platform-tabbed menu
(`scripts/generate-line-rich-menu-images.mjs`); `ocean` is the reference palette
and the wizard's default. Menus published as v1 are replaced on the next publish.
After uploading each image, `publish_menus` reads it back from
`api-data.line.me/.../content` and returns `image_check` per menu: `identical`
(same bytes) or `re-encoded` (a JPEG, or a PNG of the menu size). An unreadable
image or a PNG of another size deletes the new menu and answers
`LINE_RICH_MENU_IMAGE_INVALID`.

Rows without `workspace_id` (tenants created before Workspaces) belong to the
home Workspace of 修改單 D. Once that Workspace is active and on
`CMWEBS_LINE_WORKER_WORKSPACES`, `lineSendRoute_('')` sends through its OA, and
forwarded webhooks for it also match those rows. No other Workspace claims them,
and nothing changes while the list is empty.
The Worker `audience_check` also returns `not_friend_ids` to Apps Script, which
turns them into `not_friend_names` (tenant or member names) per group for the
owner. LINE IDs never reach the page.
