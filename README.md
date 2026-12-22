# Print Easy Desktop

**Print Easy Desktop** is an open-source smart document-uploading and printing management system built for Xerox shops, printing counters, and internet cafes on Windows.

Customers scan a shop's unique QR code with their mobile phone browser—**with zero app installation and zero online payments**—upload documents (`PDF`, `DOCX`, `JPG`, `JPEG`, `PNG`), choose print preferences, and submit orders that appear instantly on the shop owner's **Windows Desktop** dashboard via Socket.IO. Shop owners preview files, approve or reject orders, print securely through Windows printers with two-stage spooler verification, and confirm **Cash or UPI** payments offline at the counter.

> **Important Design Principle:** Payment is **100% offline at the shop counter** (Cash or UPI recorded manually by the owner), and **nothing prints automatically** without explicit owner approval and print confirmation.

---

## Features

### Owner Windows Desktop Application (Electron + Next.js)
- **Authentication & Shop Setup**: Owner registration, login, logout, token-based forgot/reset password flow, unique permanent `shopId` generation, and customizable per-page / finishing pricing (`B&W`, `Colour`, `Single`/`Double-sided`, `Photocopy`, `Binding`, `Lamination`, `Scanning`).
- **Real-Time Dashboard & Live Queue**: Instant `order:created` alerts via Socket.IO room `shop:<shopId>`, notification sound toggle, native desktop notifications, missed-order recovery on reconnect, and live KPIs (`Total`, `New`, `Pending`, `Approved`, `Completed`, `Today's Revenue`, `Unpaid Orders`).
- **Order Review & Secure File Access**: Filter/search orders, inspect uploaded PDFs/images via authenticated owner routes (`/api/owner/files/[fileId]`), approve orders, or reject with reason while syncing customer tracking pages in real time.
- **Multi-Format Print Engine**:
  - Direct **PDF** printing (rendered with `pdfjs-dist` in an isolated Electron print window)
  - Aspect-ratio-preserving **JPG / JPEG / PNG** to PDF conversion via `sharp` + `pdf-lib` (flattening transparent PNG backgrounds onto white and enforcing decompression pixel guards)
  - Headless **LibreOffice** adapter for **DOCX** to PDF conversion (`SOFFICE_PATH` support, timeout handling, and blank-PDF rejection)
- **Advanced Print Configuration & Windows Spooler Verification**:
  - Supports `A4`, `A3`, `A5`, `Letter`, `Legal`, `Portrait`/`Landscape`, `B&W`/`Colour`, `Single`/`Double-sided Long Edge`/`Short Edge`, `1–500` copies, custom page ranges (`1-3, 5`), scaling (`Fit`, `Actual`, `Fill`), and margins (`Default`, `Custom`, driver-verified `Borderless`).
  - Independent `PrintJob` records per file with atomic concurrency locks, SHA-256 conversion hash verification, two-stage Windows spooler monitoring (`Get-PrintJob` / `Get-Printer`), and safe **`Uncertain`** handling that never auto-reprints without explicit owner tray confirmation.
- **Offline Payment Tracking**: Separate `orderStatus` and `paymentStatus` (`Unpaid` / `Paid`), manual **Cash** or **UPI** recording, and clear visibility of completed-but-unpaid orders.
- **QR Code Management**: Auto-generated shop QR code with PNG export, printable A4 shop poster PDF download, localhost/LAN IP detection warnings, and confirmation-guarded regeneration.
- **Desktop Packaging & Recovery**: Encrypted Windows DPAPI configuration (`safeStorage`), secret-scrubbed logs, crash recovery transitioning interrupted `printing` jobs to `uncertain`, and SHA-256 verified backup/restore scripts.

### Customer Mobile Website (No App Required)
- Mobile-first `/shop/[shopId]` page displaying shop info and live shop pricing
- Multi-file upload (`PDF`, `DOCX`, `JPG`, `JPEG`, `PNG`; up to `25 MB`/file and `10` files/order) with content/magic-byte validation
- Per-document print preferences and live estimated price summary
- Live customer order tracking (`/track/[orderId]`) synced over Socket.IO room `order:<orderId>` without exposing other customers' data

---

## Screenshots

Application screenshots are planned and coming soon. Captures will be added under `docs/screenshots/` once clean-UI demonstrations are prepared (without exposing any customer documents or shop credentials).

---

## Technology Stack

- **Frontend**: Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, Lucide Icons
- **Backend & Real-Time**: Node.js, Express 5, Socket.IO, Mongoose / MongoDB Atlas, Multer
- **Auth & Security**: `jose` (HTTP-only JWT cookies), `bcryptjs`, Zod validation, Windows DPAPI (`electron.safeStorage`), magic-byte content inspection
- **Document & QR Processing**: `pdfjs-dist`, `pdf-lib`, `sharp`, `qrcode`, headless LibreOffice (`soffice.exe`)
- **Desktop & Packaging**: Electron 42.11.18, Electron Builder (`nsis`), Windows PowerShell spooler inspection

---

## Architecture Overview

```text
Customer Phone Browser (/shop/[shopId] & /track/[orderId])
        │  HTTPS / LAN HTTP + Multer Upload + Socket.IO (order:<orderId>)
        ▼
Express 5 + Next.js Server + Socket.IO (server/index.ts)
  ├── Magic-byte validation & private disk storage (storage/uploads/ — outside public/)
  ├── MongoDB Atlas (Users, Shops, Orders, Files, PrintJobs)
  ├── Multi-format normalization -> PDF (sharp/pdf-lib for images, LibreOffice for DOCX)
  └── Authenticated Owner APIs & Socket.IO room (shop:<shopId>)
        │
        ▼
Electron Windows Desktop App (electron/main.ts)
  ├── Encrypted DPAPI Secrets & Logs (%APPDATA%\Print Easy\)
  ├── Authenticated PDF Fetch (/api/owner/files/[fileId]) -> Hidden PDF Render Window
  └── Windows Printer Discovery & Two-Stage Spooler Verification (Get-Printer / Get-PrintJob)
```

---

## Prerequisites

### For Development / Building From Source
- **Windows 10 or Windows 11 (64-bit)** *(required for Electron printing and Windows spooler queries; Next.js/API parts run cross-platform)*
- **Node.js 20 LTS** and **npm**
- **MongoDB Atlas** cluster (or local MongoDB server)
- **LibreOffice** *(optional — required only for `.docx` printing; PDF/JPG/JPEG/PNG work without it)*

### For Fresh Windows End-User Installation (Packaged Installer)
- **Windows 10 / 11 (64-bit)** (no Node.js or administrator rights required)
- **MongoDB Atlas** connection string
- **LibreOffice** *(optional — only if `.docx` printing is enabled)*:
  ```powershell
  winget install TheDocumentFoundation.LibreOffice
  ```

---

## Installation Instructions (From Source)

1. **Clone the repository**:
   ```bash
   git clone https://github.com/vanguruchetanreddy-dev/print-easy-desktop.git
   cd print-easy-desktop
   ```
2. **Install dependencies**:
   ```bash
   npm install
   ```
3. **Create your local environment file** from the safe template:
   ```bash
   copy .env.example .env.local
   ```
   Edit `.env.local` with your values (never commit `.env.local`).

---

## MongoDB Configuration

1. Create a free or dedicated cluster in [MongoDB Atlas](https://cloud.mongodb.com).
2. Under **Database Access**, create a database user with read/write access on database `print_easy`.
   - If your password contains `@` or special URI characters, **URL-encode** them (for example `@` -> `%40`).
3. Under **Network Access**, allowlist your development/shop IP address.
4. Set `MONGODB_URI`, `MONGODB_DB_NAME=print_easy`, and a strong random `JWT_SECRET` (at least 32 characters) in `.env.local`:
   ```env
   MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/print_easy?retryWrites=true&w=majority
   MONGODB_DB_NAME=print_easy
   JWT_SECRET=replace-with-a-secure-random-64-char-hex-string
   ```
5. Verify health once running at `http://localhost:3000/api/health`.

---

## Development Instructions

Start the development Next.js + Express + Socket.IO server and Electron desktop client together:

```bash
npm run dev
```

Useful scripts:
- `npm run dev` — Starts `tsx watch server/index.ts`, waits for `/api/health`, then compiles `tsconfig.electron.json` and launches `electron .`
- `npm run dev:server` — Runs only the custom Express + Next.js + Socket.IO development server
- `npm run typecheck` — Runs `tsc --noEmit`
- `npm run lint` — Runs ESLint 9 CLI checks using `eslint .`
- `npm run build` — Builds Next.js (`.next`), server (`dist-server/`), and Electron (`dist-electron/`)
- `npm run test:phase2` … `npm run test:phase12` — Runs isolated automated tests using `mongodb-memory-server`
- `npm run backup:create -- "<backup-dir>"` / `npm run backup:restore -- "<backup-folder>"` — Creates/restores SHA-256 verified DB + private file snapshots without exporting credentials

---

## Installing & Running on a Fresh Windows Computer

1. Build or obtain the Windows NSIS installer (`npm run build && npm run dist:win` produces `release/Print-Easy-Setup-1.0.0.exe`).
   - *Security release note: Any pre-existing `Print-Easy-Setup-1.0.0.exe` installer built before the recent dependency upgrades (`pdfjs-dist@6.5.438`, `sharp@0.35.6`, `electron@42.11.18`) predates those upgrades and should not be treated as the updated security release until rebuilt cleanly from current source (`npm run build && npm run dist:win`).*
2. Double-click `Print-Easy-Setup-1.0.0.exe` (installed per-user into `%LOCALAPPDATA%\Programs\Print Easy\`, keeping persistent data in `%APPDATA%\Print Easy\`).
   - *Note: Unsigned community builds trigger Windows Defender SmartScreen ("More info" -> "Run anyway") unless signed with an Authenticode certificate (`CSC_LINK` / `CSC_KEY_PASSWORD`).*
3. Launch **Print Easy** from the Desktop or Start Menu shortcut.
4. On first launch, **System & Setup** (`/desktop/system`) opens automatically:
   - Enter your MongoDB Atlas URI, confirm database `print_easy` and port (`3000`), click **Test Connection**, then click **Save & Apply Securely** (encrypted on disk via Windows DPAPI).
   - Set **Public Upload / QR Base URL** (`NEXT_PUBLIC_APP_URL`) to your shop PC's static Wi-Fi LAN IP (e.g., `http://192.168.1.50:3000`) or an HTTPS tunnel URL so customer phones can connect, and permit inbound TCP port `3000` in Windows Defender Firewall on your Private Wi-Fi network.
5. Register your **Owner Account** (`/desktop/register`), register **Shop Details** (`/desktop/setup`), set **Pricing** (`/desktop/pricing`), select your **Default Printer** (`/desktop/printers`), and download/print your **QR Poster** (`/desktop/qr`).

See [`docs/BETA_DEPLOYMENT_GUIDE.md`](./docs/BETA_DEPLOYMENT_GUIDE.md), [`docs/PRODUCTION_RUNBOOK.md`](./docs/PRODUCTION_RUNBOOK.md), and [`docs/SHOP_OWNER_USER_GUIDE.md`](./docs/SHOP_OWNER_USER_GUIDE.md) for detailed walkthroughs.

---

## Printer Configuration

1. Install and test your printer in Windows **Settings -> Printers & scanners**.
2. Open **Printers** (`/desktop/printers`) inside Print Easy Desktop and click **Refresh Printers**.
   - Print Easy queries both `webContents.getPrintersAsync()` and Windows PowerShell (`Get-Printer` / capabilities) to surface online/offline/paused status, colour support, duplex modes, and paper sizes without fabricating missing capabilities.
3. Click **Set as Shop Default** on your main counter printer. You can override the target printer per individual print job inside **Order Details** or **Print Queue** without overwriting the shop default.
4. **DOCX Support**: Install LibreOffice and verify **LibreOffice Status** shows **Available** inside **System & Setup** (`/desktop/system`), or set `SOFFICE_PATH` to `C:\Program Files\LibreOffice\program\soffice.exe`.
5. **Uncertain Spooler Jobs**: If Windows clears a spooler job or disconnects mid-print, Print Easy marks the job `uncertain` and waits for the owner to inspect the physical tray (**Confirm Printed Physically** or **Retry Print (After Checking Tray)**).

---

## Troubleshooting

| Symptom | Cause & Fix |
|---|---|
| Customer phone cannot open scanned QR URL | Ensure `NEXT_PUBLIC_APP_URL` is **not** `localhost`; set it to `http://<SHOP-PC-LAN-IP>:3000` (or HTTPS tunnel), allow TCP port `3000` in Windows Firewall, and regenerate the QR code. |
| `.docx` print job fails with converter unavailable | Install LibreOffice or set `SOFFICE_PATH` in `/desktop/system`. PDF, JPG, JPEG, and PNG continue working without LibreOffice. |
| Port `3000` already in use (`EADDRINUSE`) | Close the conflicting app or change **Local Server Port** in `/desktop/system` and update your QR URL. |
| MongoDB connection error (`503` / Atlas timeout) | Check internet access, Atlas Network Access IP allowlist, and ensure `@` or reserved password characters are URL-encoded (`%40`). |
| Desktop logs & diagnostics | Open **System & Setup** -> **Open Logs Folder** (`%APPDATA%\Print Easy\logs\app.log`, scrubbed of credentials). |

---

## Roadmap & Current Status

- [x] Phases 1–12 implemented: Auth, Shop Registration, QR Posters, Mobile Upload, Multi-Format Conversion, Spooler Verification, Real-Time Socket.IO, Offline Cash/UPI Payments, DPAPI Packaging, Verified Backup/Restore
- [x] Pre-pilot guides and checklists prepared under [`docs/`](./docs/)
- [ ] On-site clean Windows 10/11 GUI installation & physical Xerox printer pilot validation ([`docs/REAL_WORLD_TEST_CHECKLIST.md`](./docs/REAL_WORLD_TEST_CHECKLIST.md))
- [ ] Authenticode code-signing (`CSC_LINK`) for Windows installer distribution without SmartScreen warnings
- [ ] Optional automated local/cloud backup scheduling UI for non-technical shop owners

---

## Licensing & Third-Party Notices

- Source code in this repository is licensed under the **MIT License** — see [`LICENSE`](./LICENSE).
- All direct dependencies use MIT-compatible permissive licenses (`MIT`, `MIT-0`, `Apache-2.0`, `BSD-3-Clause`, `ISC`, plus dual-licensed `jszip` elected under `MIT`). Note: Windows native binary builds bundle `sharp`'s prebuilt `@img/sharp-win32-x64` binary (`Apache-2.0 AND LGPL-3.0-or-later` for bundled `libvips`); include third-party notices when distributing compiled installer binaries.
- Automated verification runs against `mongodb-memory-server` and mock printer hardware where physical printers are absent; see [`docs/KNOWN_LIMITATIONS.md`](./docs/KNOWN_LIMITATIONS.md).

---

## Contributing & Security

- Please read [`CONTRIBUTING.md`](./CONTRIBUTING.md) and [`CODE_OF_CONDUCT.md`](./CODE_OF_CONDUCT.md) before submitting pull requests.
- To report security issues privately, follow [`SECURITY.md`](./SECURITY.md).
