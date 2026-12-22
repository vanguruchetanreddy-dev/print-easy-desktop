# Print Easy Desktop — Pre-Pilot Readiness Status & Gate (Phase 14A)

This document summarizes the verified pre-pilot readiness of **Print Easy Desktop (`Print-Easy-Setup-1.0.0.exe`)** while the target Xerox shop computer and physical printer hardware are not yet connected.

> [!IMPORTANT]
> **Physical printer printing and clean-PC GUI installation have NOT been executed yet.** Automated suites (`46/46`) verify application logic, DPAPI config encryption, SHA-256 backup/restore, multi-format conversion logic, and mocked/virtual printer flows. All physical hardware and clean-Windows checks remain gated behind on-site validation in [`REAL_WORLD_TEST_CHECKLIST.md`](./REAL_WORLD_TEST_CHECKLIST.md).

---

## 1. Current Verification Summary

| Readiness Area | Current Status | Verification Basis |
|---|---|---|
| Core Shop, QR, Upload, Order, Offline Cash/UPI Workflow | **Verified (Automated)** | Phases 2–8 automated integration tests |
| Multi-Format Document Engine (PDF, JPG, JPEG, PNG, DOCX) | **Verified (Automated / Sharp / LibreOffice adapter)** | Phase 10 automated suite (live LibreOffice binary still absent on build host) |
| Print Queue, Spooler Verification & `Uncertain` Guard | **Verified (Automated / Virtual & Mocked Spooler)** | Phase 9 & Phase 10 suites |
| Windows NSIS Installer (`Print-Easy-Setup-1.0.0.exe`) | **Built & Server-Boot Checked** | `electron-builder` NSIS output (`183,987,440` bytes); packaged server booted on local host (`200` on `/api/health`, `/desktop/system`, `/`) |
| DPAPI Credential Encryption & Secret Redaction | **Verified (Automated)** | Phase 11 & Phase 12 suites + log scrubbing scan |
| Verified Backup & Restore Round-Trip | **Verified (Automated)** | Phase 12 suite (`backup-service.ts` SHA-256 manifest + `printing` -> `uncertain` safety guard) |
| Clean Separate Windows 10/11 GUI Installation | **PENDING (Hardware Required)** | Requires physical shop / clean test Windows PC |
| Real Physical Printer Output & Hardware Faults | **PENDING (Hardware Required)** | Requires real USB/network printer on Windows |
| Live Shop Wi-Fi QR Phone Scan (Android / iOS) | **PENDING (On-Site Network Required)** | Requires shop router LAN + Firewall port `3000` |

---

## 2. Test-Data vs Production-Data Isolation Verification

Print Easy separates automated development tests from real shop customer data at two levels:

1. **Automated Test Isolation (Verified in Code)**:
   - All automated test suites (`tests/phase2-auth.test.ts` through `tests/phase12-production.test.ts`) spawn an isolated in-memory `MongoMemoryServer` database and redirect file storage (`STORAGE_DIR` / `PRINT_EASY_DATA_DIR`) into temporary folders under `storage/test-phase*-<timestamp>`.
   - They **never** write to `%APPDATA%\Print Easy\` or the live MongoDB Atlas cluster.
   - *(Note: `scripts/verify-atlas.ts` intentionally tests live Atlas connectivity using `.env.local` and is a developer-only script excluded from `Print-Easy-Setup-1.0.0.exe`.)*

2. **On-Site Pilot Isolation Rule (Mandatory Before Live Walk-In Customers)**:
   - When executing [`SAMPLE_TEST_ORDERS.md`](./SAMPLE_TEST_ORDERS.md) on the real shop Windows PC, any order submitted into the production `print_easy` database will appear in that shop's real Dashboard counters (`Total Orders`, `Today's Revenue`, `Unpaid Orders`) and Order History.
   - **Isolation Procedure**:
     1. During initial hardware & printer rehearsal, open **System & Setup** (`/desktop/system`) and set **Database Name** to `print_easy_pilot_rehearsal` (keeping your Atlas cluster URI) and register a rehearsal shop (or run test scenarios in the rehearsal database).
     2. Perform all physical printer tests from [`SAMPLE_TEST_ORDERS.md`](./SAMPLE_TEST_ORDERS.md) and the clean restore drill against `print_easy_pilot_rehearsal`.
     3. Before the shop serves real paying customers, switch **Database Name** in `/desktop/system` back to `print_easy`, click **Save & Apply Securely**, register the live shop & print the final live QR poster (`/desktop/qr`), and verify the live Dashboard starts cleanly at `0` orders and `0` revenue.

---

## 3. Backup & Recovery Readiness Review

Reviewed across [`PRODUCTION_RUNBOOK.md`](./PRODUCTION_RUNBOOK.md), [`BETA_DEPLOYMENT_GUIDE.md`](./BETA_DEPLOYMENT_GUIDE.md), and [`src/lib/backup-service.ts`](../src/lib/backup-service.ts):

- **Backup Safety Confirmed**: Backups export Extended JSON (`users`, `shops`, `orders`, `files`, `printJobs`), original files (`storage/uploads`), converted PDFs (`storage/converted`), and a SHA-256 `manifest.json` — **zero** MongoDB URIs, passwords, or JWT secrets are written into backup archives.
- **Recovery Safety Confirmed**: Restoring verified backups or rebooting after a crash converts any stale `printing` `PrintJob` records to `uncertain` (`recoverInterruptedPrintJobs()`), preventing silent double physical printing.
- **Pilot Host Note**: The installed `.exe` user environment typically will not run `npm run backup:create` unless Node.js and the source scripts are also present or **MongoDB Database Tools (`mongodump` / `mongorestore`)** are installed on the pilot PC alongside copying `%APPDATA%\Print Easy\storage\`. Confirm which backup method (`mongodump` + folder backup, or admin CLI script) will be used on the shop PC before Day 1 go-live.

---

## 4. Pre-Pilot Readiness Package Index

All pilot documentation lives under `docs/`:
- [`BETA_DEPLOYMENT_GUIDE.md`](./BETA_DEPLOYMENT_GUIDE.md) — Step-by-step installation, Atlas config, LAN QR routing, LibreOffice setup, and rollback guide
- [`REAL_WORLD_TEST_CHECKLIST.md`](./REAL_WORLD_TEST_CHECKLIST.md) — Hardware & clean-Windows sign-off sheet
- [`SAMPLE_TEST_ORDERS.md`](./SAMPLE_TEST_ORDERS.md) — Structured real-world sample orders & negative tests for on-site verification
- [`SHOP_OWNER_FEEDBACK.md`](./SHOP_OWNER_FEEDBACK.md) — Simple feedback questionnaire for the shop owner after pilot sessions
- [`PILOT_ISSUE_LOG.md`](./PILOT_ISSUE_LOG.md) — Structured issue & severity tracker for supervised deployment
- [`SHOP_OWNER_USER_GUIDE.md`](./SHOP_OWNER_USER_GUIDE.md) — Non-technical daily shop counter manual
- [`KNOWN_LIMITATIONS.md`](./KNOWN_LIMITATIONS.md) — Scope boundaries & hardware prerequisites
- [`PRODUCTION_RUNBOOK.md`](./PRODUCTION_RUNBOOK.md) — Low-level Windows storage layout, signing (`CSC_LINK`), and troubleshooting
- [`RELEASE_NOTES.md`](./RELEASE_NOTES.md) — v1.0.0 release summary

---

## 5. Pre-Deployment Go / No-Go Gates

Do **not** transition from supervised pilot to live customer walk-ins until every gate below is checked:
- [ ] Clean Windows PC install + Desktop shortcut launch + DPAPI DB connection verified
- [ ] Customer phone QR scan works over shop Wi-Fi (or HTTPS tunnel) with zero `localhost` warning
- [ ] LibreOffice (`soffice.exe`) installed if DOCX printing is advertised at the shop counter
- [ ] All valid & fault scenarios in [`SAMPLE_TEST_ORDERS.md`](./SAMPLE_TEST_ORDERS.md) executed in `print_easy_pilot_rehearsal`
- [ ] Physical printer output inspected visually for formatting, copies, colour/B&W, and duplex orientation
- [ ] Backup + verified restore tested cleanly before live launch
- [ ] Live database switched to `print_easy` (`0` test orders mixed in) and live QR poster printed
