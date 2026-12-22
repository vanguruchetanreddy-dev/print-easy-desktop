# Print Easy Desktop — Real-World Pilot Validation Checklist

Use this sign-off sheet during on-site beta setup on the shop's Windows 10/11 computer and physical printer(s). Automated integration tests (`46/46`) verify application logic and virtual/mocked hardware behavior; **every box below must be checked against real shop hardware before unattended daily use.**

- **Shop Name**: `______________________________`
- **Tester / Operator**: `______________________________`
- **Date**: `______________________________`
- **Windows Version**: `[ ] Windows 10   [ ] Windows 11  (Build: ___________)`
- **Installer File**: `Print-Easy-Setup-1.0.0.exe`
- **Physical Printer Model(s)**: `______________________________`
- **LibreOffice Installed (`soffice.exe`)**: `[ ] Yes (v________)   [ ] No (DOCX skipped)`

---

## 1. Windows Installation & First Launch
- [ ] Run `Print-Easy-Setup-1.0.0.exe` as a standard Windows user (no admin elevation).
- [ ] Bypass SmartScreen intentionally (*More info -> Run anyway*) and record appearance for shop staff training.
- [ ] Select/confirm install directory (`%LOCALAPPDATA%\Programs\Print Easy\`) and finish installer.
- [ ] Verify Desktop shortcut (`Print Easy`) and Start Menu entry open the desktop app cleanly.
- [ ] Verify first launch without prior config automatically opens **System & Setup** (`/desktop/system`) instead of showing a blank/broken screen.

## 2. MongoDB Atlas Connection & Persistence
- [ ] Enter valid MongoDB Atlas `mongodb+srv://...` URI and click **Test Connection** -> confirms success.
- [ ] Click **Save & Apply Securely** -> confirms **DPAPI Encrypted** status and server restart succeeds.
- [ ] Verify **Logs** / **Recent Scrubbed Logs** contain zero plaintext passwords, MongoDB URIs, or JWT tokens.
- [ ] Test **Wrong URI / Network Disconnected** temporarily -> verify `/desktop/system` shows actionable connection error without crashing.

## 3. Owner Account, Login, Logout & Shop Registration
- [ ] Register a new Shop Owner (`/desktop/register`), then log out and log back in (`/desktop/login`).
- [ ] Verify forgot-password reset flow (`/desktop/forgot-password` / `/desktop/reset-password`) works cleanly.
- [ ] Register Shop details (`/desktop/setup`) -> confirm permanent unique `shopId` is assigned.
- [ ] Configure shop prices (`/desktop/pricing`) and confirm values persist across reload.
- [ ] Verify **QR Code** (`/desktop/qr`): set `NEXT_PUBLIC_APP_URL` to shop Wi-Fi LAN IP (`http://<LAN-IP>:3000`) or public tunnel URL, regenerate QR, verify zero `localhost` warning, and print/download A4 QR poster.

## 4. Customer Mobile QR Upload & Order Submission
- [ ] Scan the printed QR code using a real **Android** smartphone camera and an **iOS** iPhone camera.
- [ ] Confirm shop landing page (`/shop/[shopId]`) loads quickly with accurate shop name, address, and prices.
- [ ] Confirm **NO online payment** option, button, or checkout gateway appears anywhere.
- [ ] Test uploading multiple supported files (`PDF`, `JPG`, `PNG`, `DOCX` up to 10 files / 25 MB each) and removing a file before submission.
- [ ] Test rejecting an invalid/unsupported file type or oversized (>25 MB) file with clear mobile validation errors.
- [ ] Verify live estimated price calculation changes accurately when toggling B&W/Colour, Single/Double-sided, and Copies.
- [ ] Submit order -> verify Order Confirmation screen shows generated `ORD-...` ID and live order tracking link (`/track/[orderId]`).
- [ ] Verify **real-time Socket.IO notification** & sound immediately alert the Owner Dashboard without refreshing.

## 5. Owner Approval, Rejection, Preview & Download
- [ ] Open incoming order -> verify **Preview** displays uploaded PDF and images cleanly inside the desktop app.
- [ ] Verify **Download** saves the original uploaded file securely with correct filename.
- [ ] Submit a test bad order -> click **Reject Order**, enter a rejection reason, confirm customer `/track/[orderId]` updates immediately to **Rejected** with the reason (and no private files exposed).
- [ ] On valid test orders -> click **Approve Order** and confirm status transitions to **Approved** (and **never** prints before approval).

## 6. Printer Discovery & Default Printer Selection
- [ ] Open **Printers** (`/desktop/printers`), click **Refresh Printers**, and verify all connected Windows printers appear with real online/offline status and Windows-reported capabilities (Paper sizes, Colour, Duplex).
- [ ] Click **Set as Shop Default** on the counter printer -> restart Print Easy Desktop and confirm the default printer selection remains persisted.
- [ ] Verify selecting an alternate printer on a single job in Order Details / Print Queue does **not** overwrite the saved Shop Default printer.

## 7. Real Physical Printing — All Supported Formats & Settings
- [ ] **PDF** (single-page & multi-page, portrait & landscape) prints accurately.
- [ ] **JPG / JPEG** image prints cleanly with **Fit to Page**, **Actual Size**, and **Fill Page** without unintended clipping.
- [ ] **PNG** with transparent background prints cleanly (white background, no solid black artifacts).
- [ ] **DOCX** (with LibreOffice installed) converts and prints with preserved formatting; verify clear unavailable warning when `SOFFICE_PATH` is absent/misconfigured.
- [ ] Verify print settings fidelity on physical paper:
  - [ ] Paper sizes supported by hardware (`A4`, plus `A3` / `A5` / `Letter` / `Legal` if supported)
  - [ ] Orientation (`Portrait` / `Landscape`)
  - [ ] Color Mode (`Black & White` / `Colour`, respecting non-colour hardware locks)
  - [ ] Duplex (`Single-sided`, `Double-sided Long Edge`, `Double-sided Short Edge` if hardware supports)
  - [ ] Multiple copies (`3` copies) & custom page ranges (`1-2`, `2,4`)
  - [ ] Margins (`Default 10 mm`, `Custom 5 mm`, `None` if borderless supported)
- [ ] Multi-file order (`2+` files): confirm independent `PrintJob` cards track separately and parent order moves from **Printing** -> **Completed** **only after every required file completes**.

## 8. Physical Fault, Failed Job & Uncertain Job Safety
- [ ] Pause printer in Windows Queue or pull paper tray / disconnect USB mid-queue -> verify job reports **Failed** with understandable error text and **does NOT** mark order Completed.
- [ ] Restore paper / reconnect USB / unpause printer -> click **Retry Print** -> verify clean recovery and completion.
- [ ] Simulate/observe an **Uncertain** job -> verify Print Easy **does NOT auto-retry**, and requires explicit owner inspection via **Confirm Printed Physically** or **Retry Print (After Checking Tray)**.

## 9. Offline Payment Recording & Order Completion
- [ ] Verify completed order can still show **Unpaid** on Dashboard (`Unpaid Orders` counter) until paid.
- [ ] Record one **Cash** payment and one **UPI** payment manually in Order Details -> confirm Dashboard Cash collections, UPI collections, and Daily Revenue update accurately.
- [ ] Verify closed completed/paid orders appear cleanly in **Order History** (`/desktop/history`).

## 10. Browser vs Desktop Safety Boundary
- [ ] Open `http://localhost:3000/desktop/print-queue` in Chrome/Edge -> verify browser protection disables local printing and instructs the owner to use **Print Easy Desktop**.

## 11. Backup & Verified Restore Drill
- [ ] Run `npm run backup:create -- "D:\PrintEasyBackups"` (or `mongodump` + `%APPDATA%\Print Easy\storage\` copy) and inspect `manifest.json` -> verify checksums exist and zero secrets/URIs appear in backup files.
- [ ] Perform a controlled restore test (`npm run backup:restore -- "<backup-folder>"`) into a test/staging verification run and verify orders, files, and converted PDFs restore with intact checksums.

## 12. Application Restart, Shutdown, Crash & Upgrade Recovery
- [ ] Quit Print Easy Desktop cleanly -> verify zero lingering `Print Easy.exe` or node server processes stay bound to port `3000`.
- [ ] Restart Print Easy Desktop -> verify login session/shop/default printer and order history remain intact.
- [ ] Terminate (`End Task`) mid-print on a test job -> relaunch Print Easy Desktop and verify interrupted `printing` jobs recover safely to **Uncertain** (preventing silent duplicate prints).
- [ ] Run `Print-Easy-Setup-1.0.0.exe` (reinstall / upgrade simulation) and uninstall/reinstall -> confirm `%APPDATA%\Print Easy\` storage, DPAPI config, and active orders remain preserved.

---

### Pilot Sign-Off Decision
- [ ] **PASS — Approved for Controlled Pilot Operation**
- [ ] **BLOCKED — Issues Found (see notes below):**
  - Notes: `____________________________________________________________________`
