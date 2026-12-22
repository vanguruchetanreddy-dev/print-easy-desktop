# Print Easy Desktop — Production Runbook & Validation Guide

## 1. Windows Storage Architecture & Upgrade Safety
When installed via `Print-Easy-Setup-1.0.0.exe`, Print Easy keeps executable binaries separate from shop data:

- **Application Install Folder (per-user, replaceable on upgrade)**: `%LOCALAPPDATA%\Programs\Print Easy\`
- **Persistent Shop Data Folder (`PRINT_EASY_DATA_DIR`, preserved on upgrade/uninstall)**: `%APPDATA%\Print Easy\`
  - `config\secure-config.json` — DPAPI-encrypted `MONGODB_URI` and auto-generated `JWT_SECRET`
  - `config\settings.json` — Database name, port (`3000`), `NEXT_PUBLIC_APP_URL`, optional `SOFFICE_PATH`
  - `storage\uploads\<shopId>\<orderId>\` — Original customer uploaded files (referenced by MongoDB `Files.storagePath`)
  - `storage\converted\<shopId>\<orderId>\` — Normalized printable PDFs (referenced by MongoDB `PrintJobs.convertedPdfPath` and verified via SHA-256 `convertedPdfHash`)
  - `logs\app.log` / `app.prev.log` — Redacted runtime diagnostics (2 MB rotation)

---

## 2. Clean Windows Installation Checklist (Target Clean Windows 10/11 PC)
Execute and sign off on a clean Windows 10/11 computer before shop go-live:
- [ ] Run `Print-Easy-Setup-1.0.0.exe` without Administrator privileges (`asInvoker`).
- [ ] Confirm custom installation directory selection works cleanly.
- [ ] Confirm Desktop shortcut (`Print Easy`) and Start Menu entry are created.
- [ ] Launch Print Easy Desktop from shortcut; verify `/desktop/system` opens automatically when unconfigured.
- [ ] Test & save MongoDB Atlas URI -> verify **DPAPI Encrypted** badge and clean server restart.
- [ ] Register Shop Owner, register Shop details, print/download Shop QR poster.
- [ ] Restart Print Easy Desktop -> confirm automatic login/shop & default printer persistence.
- [ ] Close Print Easy Desktop -> verify zero background `Print Easy` or port `3000` processes remain.
- [ ] Uninstall & Reinstall (and upgrade) -> confirm `%APPDATA%\Print Easy\` uploads, converted PDFs, config, and logs remain intact.

---

### 3. Physical Printer Validation Checklist (Shop Hardware Sign-Off)
Record printer details during on-site shop setup:
- **Printer Model**: `____________________`
- **Driver Name**: `____________________`
- **Reported Capabilities** (`/desktop/printers`): Sizes `________`, Colour `___`, Duplex `___`, Borderless `___`

Test cases:
- [ ] Direct **PDF** order print (portrait & landscape)
- [ ] **JPG** & **JPEG** order print (`Fit to Page`, `Actual Size`, `Fill Page`)
- [ ] Transparent **PNG** order print (verify white background, no black box)
- [ ] **DOCX** order print with LibreOffice installed (`SOFFICE_PATH` / default install)
- [ ] Paper sizes: **A4**, **A3** (if hardware supports), **Letter**, **Legal**, **A5**
- [ ] Colour vs **Black & White / Grayscale**
- [ ] **Single-sided** vs **Double-sided** (Long-Edge & Short-Edge, when supported)
- [ ] **Multiple copies** (e.g., 3 copies) & custom **Page ranges** (`1-2`, `2,4`)
- [ ] **Margins**: Default (`10 mm`), Custom (`5 mm`), Borderless (`None`, only if printer supports)
- [ ] Hardware fault tests: Unplug USB / disable Wi-Fi mid-queue, Pause printer in Windows Queue, verify **Failed** status, reconnect/resume -> **Retry Print**, verify **Uncertain** job requires explicit tray check confirmation before completion or retry.

---

## 4. LibreOffice Requirement for DOCX Printing
Print Easy does **not** bundle or silently install LibreOffice.
1. PDF, JPG, JPEG, and PNG work immediately without LibreOffice.
2. To enable `.docx` printing on the Windows PC, install LibreOffice:
   ```powershell
   winget install TheDocumentFoundation.LibreOffice
   ```
3. Restart Print Easy Desktop or browse to `C:\Program Files\LibreOffice\program\soffice.exe` inside **System & Setup** (`/desktop/system`).

---

## 5. Backup & Restore Procedures

### Data Relationships
- MongoDB `Orders` reference uploaded `Files` via `items[].fileId` -> disk path `uploads/<shopId>/<orderId>/<uuid>.<ext>`.
- MongoDB `PrintJobs` reference both `orderId`, `fileId`, and normalized PDFs at `converted/<shopId>/<orderId>/<jobId>-<uuid>.pdf` (`convertedPdfHash` SHA-256).
- Retention cleanup (`cleanupExpiredDocuments`) never deletes files for active orders (`Pending`, `New Order`, `Under Review`, `Approved`, `Printing`).

### Procedure A: Built-in Verified Print Easy Backup & Restore
Never store `MONGODB_URI`, passwords, or `JWT_SECRET` inside backup archives.
```powershell
# Create verified snapshot (db/*.ejson + storage/uploads + storage/converted + SHA-256 manifest.json)
npm run backup:create -- "D:\PrintEasyBackups"

# Verify checksums and restore cleanly (any interrupted "printing" job becomes "uncertain")
npm run backup:restore -- "D:\PrintEasyBackups\print-easy-backup-YYYY-MM-DD..."
```

### Procedure B: Official MongoDB Database Tools (`mongodump` / `mongorestore`)
1. Run `mongodump` reading your Atlas URI securely at prompt or env var (never pass password in committed scripts):
   ```powershell
   mongodump --uri="$env:MONGODB_URI" --db=print_easy --out="D:\PrintEasyBackups\atlas-dump"
   ```
2. Back up `%APPDATA%\Print Easy\storage\` (both `uploads` and `converted`) alongside the dump.
3. To restore:
   ```powershell
   mongorestore --uri="$env:MONGODB_URI" --db=print_easy "D:\PrintEasyBackups\atlas-dump\print_easy"
   ```
   Copy `%APPDATA%\Print Easy\storage\` back before launching Print Easy Desktop. On first startup, `recoverInterruptedPrintJobs()` marks any pre-crash `printing` jobs as `uncertain` cleanly.

---

## 6. Release, Signing, SmartScreen & Rollback
- **Installer Naming**: `Print-Easy-Setup-<semver>.exe` (current: `Print-Easy-Setup-1.0.0.exe`).
- **Unsigned Installer Warning (Windows SmartScreen)**: Current release builds do not embed an Authenticode code-signing certificate, so Windows Defender SmartScreen may display *"Windows protected your PC"*. To configure production signing prior to public distribution:
  1. Obtain an EV or OV Windows Authenticode `.pfx` certificate (or Azure Trusted Signing / Hardware Token).
  2. Set `CSC_LINK` (path/base64 `.pfx`) and `CSC_KEY_PASSWORD` strictly in CI/release environment variables (never in Git).
  3. Rebuild `npm run build` then `npm run dist:win`, and verify signature with `signtool verify /pa release\Print-Easy-Setup-<version>.exe`.
- **Upgrades & Rollback**: Run the newer (or prior) `Print-Easy-Setup-<version>.exe` installer; `%APPDATA%\Print Easy\` storage, DPAPI config, and logs are preserved. Close Print Easy Desktop before downgrading and take a backup first if schema changes occurred.

---

## 7. Production Troubleshooting Quick Reference
- **MongoDB Unavailable / Network Disconnected**: Customer orders still validate server errors (`503`); owner `/desktop/system` provides **Test Connection** & **Restart Server**. Check internet, Atlas IP Access List, and `%40` URL encoding for passwords with `@`.
- **Port 3000 Conflict (`EADDRINUSE`)**: Close the conflicting service or change **Local Server Port** (e.g. `3005`) in `/desktop/system`.
- **Corrupted Config (`secure-config.json` / `settings.json`)**: Print Easy automatically quarantines unreadable config files to `*.corrupted-<timestamp>.bak` and opens `/desktop/system` with a recovery notice instead of crashing.
- **Disk Full (`ENOSPC`)**: Upload/conversion APIs return HTTP `507 Insufficient Storage`; run retention cleanup or free space on the `%APPDATA%` drive.
