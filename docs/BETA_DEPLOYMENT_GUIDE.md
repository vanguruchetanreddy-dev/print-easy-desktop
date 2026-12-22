# Print Easy Desktop — Controlled Pilot Beta Deployment Guide (v1.0.0)

This guide covers preparing, installing, configuring, and verifying **Print Easy Desktop (`Print-Easy-Setup-1.0.0.exe`)** for a controlled real-world beta pilot at one print/Xerox shop.

> [!IMPORTANT]
> Automated tests (`46/46`), production builds, and packaged server boot checks have passed. **Clean Windows PC installation and real physical printer verification must be completed on-site using [`REAL_WORLD_TEST_CHECKLIST.md`](./REAL_WORLD_TEST_CHECKLIST.md) before daily customer traffic.**

---

## 1. Pre-Pilot Hardware & Network Prerequisites

Verify the shop computer meets these requirements before installation:

- **Operating System**: Windows 10 (64-bit) or Windows 11 (64-bit). Administrator privileges are **not** required (`asInvoker` per-user installer).
- **Network**: Stable internet connection for MongoDB Atlas access, plus a local Wi-Fi network (or hosted domain/tunnel URL) so customer phones can reach the shop's upload page when scanning the QR code.
- **Port Availability**: TCP port `3000` (default) available for local HTTP + Socket.IO traffic. Configurable inside **System & Setup** (`/desktop/system`).
- **Printers**: At least one physical Windows printer installed, powered on, and verified in Windows **Settings -> Bluetooth & devices -> Printers & scanners**.
- **Optional (DOCX Printing)**: LibreOffice installed on the shop PC if customers will print `.docx` files directly. PDF, JPG, JPEG, and PNG work without LibreOffice.
- **Backup Location**: External USB drive, secondary local drive (`D:\`), or private cloud-excluded folder for daily verified backups.

---

## 2. MongoDB Atlas Setup Checklist

Print Easy Desktop requires a MongoDB Atlas (or MongoDB 6+) connection string saved securely per Windows user via DPAPI.

1. Sign in to [MongoDB Atlas](https://cloud.mongodb.com) and verify an active cluster (database name: `print_easy`).
2. Under **Database Access**, create a dedicated database user with **Read and write to any database** permissions on `print_easy`.
   - **Important**: If the generated password contains `@`, `:`, `/`, `?`, or `#`, URL-encode those characters in the URI (for example, replace `@` with `%40`).
3. Under **Network Access**, add the print shop's public IP address (or temporary pilot IP rule if on a dynamic shop ISP; tighten to the shop's static IP where possible).
4. Copy the Node.js `mongodb+srv://...` connection string (do **not** leave `<username>`, `<password>`, or `<cluster>` placeholders).
5. **Security Rule**: Never store the connection string in plaintext files on the shop desktop, shared notes, or Git. Print Easy Desktop encrypts it using Windows DPAPI inside `%APPDATA%\Print Easy\config\secure-config.json`.

---

## 3. Clean Windows Installation & First Launch

> [!NOTE]
> `Print-Easy-Setup-1.0.0.exe` is currently **unsigned** (no Authenticode certificate yet). Windows Defender SmartScreen may display *"Windows protected your PC"*. Verify the SHA-256 / exact release copy from the deployment package before bypassing SmartScreen.

### Installation Steps
1. Preserve/verify the exact installer file: `release\Print-Easy-Setup-1.0.0.exe`.
2. Double-click `Print-Easy-Setup-1.0.0.exe`.
   - If Windows SmartScreen appears: click **More info** -> **Run anyway**.
3. Choose the installation directory (default per-user location: `%LOCALAPPDATA%\Programs\Print Easy\`) and complete the NSIS wizard.
4. Confirm that:
   - The **Print Easy** Desktop shortcut is created.
   - The **Print Easy** Start Menu entry is created.
5. Double-click the **Print Easy** Desktop shortcut to launch.

### Persistent Data Locations (Preserved Across Upgrades)
All shop state stays outside the install folder inside `%APPDATA%\Print Easy\`:
- `config\secure-config.json` — Windows DPAPI-encrypted `MONGODB_URI` & auto-generated `JWT_SECRET`
- `config\settings.json` — Database name (`print_easy`), local server port (`3000`), Public Upload URL, optional `SOFFICE_PATH`
- `storage\uploads\<shopId>\<orderId>\` — Original uploaded customer documents
- `storage\converted\<shopId>\<orderId>\` — Converted normalized PDFs for printing
- `logs\app.log` / `app.prev.log` — Redacted runtime diagnostics (2 MB rotation)

---

## 4. First-Launch Database & Server Configuration

When Print Easy launches for the first time without configuration, it opens **Print Easy — System Setup & Diagnostics** (`/desktop/system`).

1. Under **MongoDB Configuration**:
   - Paste your MongoDB Atlas `mongodb+srv://...` connection string.
   - Confirm **Database Name** is `print_easy`.
   - Confirm **Local Server Port** (`3000` default; change e.g. to `3005` only if port `3000` conflicts).
   - Set **Public Upload / QR Base URL** (see Section 5 below).
2. Click **Test Connection** to verify Atlas connectivity before saving.
3. Click **Save & Apply Securely**.
   - Verify the status confirms **DPAPI Encrypted** storage and the local server restarts cleanly.
4. Click **Owner Login** (or **Open Dashboard** -> **Register**) to set up the shop owner account.

---

## 5. Customer Phone QR Access (Same-Wi-Fi LAN vs Public URL)

Customer smartphones **cannot** open `http://localhost:3000`. Before printing your counter QR poster:

1. Decide how customer phones will reach the shop PC:
   - **Option A — Shop Wi-Fi / LAN Pilot (Standard Counter Setup)**:
     - Ensure the shop PC and customer Wi-Fi are on the same local router/LAN.
     - Find the shop PC's LAN IPv4 address (for example `http://192.168.1.50:3000` — `/desktop/qr` automatically shows the detected LAN IP warning if set to `localhost`).
     - In **System & Setup** (`/desktop/system`), set **Public Upload / QR Base URL** to `http://<SHOP-PC-LAN-IP>:3000` and click **Save & Apply Securely**.
     - Allow inbound TCP traffic on port `3000` in **Windows Defender Firewall** for the shop's **Private** Wi-Fi profile so phones on the shop Wi-Fi can load `/shop/[shopId]`.
     - *(Tip: Reserve a static DHCP lease for the shop PC in the shop router so its LAN IP never changes after rebooting.)*
   - **Option B — Hosted Domain / Reverse Tunnel**:
     - If customers use mobile data (4G/5G) instead of shop Wi-Fi, point a public HTTPS reverse proxy / tunnel URL to `http://localhost:3000` and set **Public Upload / QR Base URL** to that `https://...` URL.
2. Go to **QR Code** (`/desktop/qr`) in the desktop sidebar and click **Regenerate QR Code** if the URL changed after shop registration.
3. Verify there is no amber `localhost` warning banner, scan the preview with a phone camera, and test opening `/shop/[shopId]`.

---

## 6. Owner Account, Shop Registration, Pricing & Printer Setup

1. **Create Owner Account** (`/desktop/register`):
   - Enter Owner Name, Email, and a strong password (hashed via bcrypt; forgot-password reset flow uses SMTP if configured or server console link in dev).
2. **Register Shop** (`/desktop/setup`):
   - Enter Shop Name, Owner Name, Mobile Number, Shop Address, and Email.
   - Click Register Shop; Print Easy generates a permanent unique `shopId` and initial QR code.
3. **Configure Pricing** (`/desktop/pricing`):
   - Review defaults and update actual shop rates (B&W Single/Double per page, Colour Single/Double per page, Photocopy rates, Spiral Binding, Lamination, Scanning, Currency).
4. **Configure Default Printer** (`/desktop/printers`):
   - Click **Refresh Printers** and verify your Windows printer appears with status, paper sizes, colour, and duplex capabilities.
   - Click **Set as Shop Default** on your primary counter printer.
5. **Print Counter QR Poster** (`/desktop/qr`):
   - Click **Print QR Poster** or **Download Printable Shop Poster (A4 PDF)** and laminate/display it at the counter.

---

## 7. LibreOffice Installation (Required for DOCX Printing Only)

Print Easy does **not** bundle or silently install LibreOffice.
- PDF, JPG, JPEG, and PNG documents print immediately without LibreOffice.
- If the shop wants `.docx` printing:
  1. Install LibreOffice cleanly via PowerShell (or official installer from libreoffice.org):
     ```powershell
     winget install TheDocumentFoundation.LibreOffice
     ```
  2. Open **System & Setup** (`/desktop/system`), verify **LibreOffice Status** shows **Available** (or browse to `C:\Program Files\LibreOffice\program\soffice.exe` in `SOFFICE_PATH`), and save.

---

## 8. Daily Backup & Disaster Recovery Configuration

Print Easy provides a built-in verified snapshot command (`backup:create` / `backup:restore`) plus MongoDB `mongodump` / `mongorestore` support.

### Daily Pilot Backup Schedule (Recommended: Every Evening at Closing)
1. Close active printing before taking a restore point, or verify no jobs are stuck in `printing`.
2. From the project/admin script environment (or scheduled Windows Task on the pilot host with `MONGODB_URI` & `PRINT_EASY_DATA_DIR` set), run:
   ```powershell
   npm run backup:create -- "D:\PrintEasyBackups"
   ```
   This captures all 5 MongoDB collections (`users`, `shops`, `orders`, `files`, `printJobs` in Extended JSON) plus `storage/uploads` and `storage/converted`, verified with SHA-256 checksums inside `manifest.json` **without exporting credentials or JWT secrets**.
3. Alternatively, use MongoDB Database Tools (`mongodump` reading `$env:MONGODB_URI`) plus a zip/copy of `%APPDATA%\Print Easy\storage\`.
4. Before go-live, perform **one full dry-run restore test** using `npm run backup:restore` as detailed in [`REAL_WORLD_TEST_CHECKLIST.md`](./REAL_WORLD_TEST_CHECKLIST.md).

---

## 9. Safe Upgrades & Rollback Procedure

1. Keep a copy of the known-good installer `Print-Easy-Setup-1.0.0.exe` in a safe folder (`D:\PrintEasyInstallers\`) on the pilot PC.
2. Before installing any future beta build (`Print-Easy-Setup-1.0.x.exe`):
   - Complete or settle all active `printing` jobs.
   - Fully quit **Print Easy Desktop** (verify no background `Print Easy` process remains in Task Manager).
   - Take a fresh backup (`npm run backup:create`).
3. Run the new installer; `%APPDATA%\Print Easy\` config, encrypted URI, uploads, and logs are preserved.
4. **Rollback**: Quit the new version, re-run `Print-Easy-Setup-1.0.0.exe` over the install directory, and restore the pre-upgrade backup if schema changes were involved.
