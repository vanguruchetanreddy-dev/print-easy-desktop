# Print Easy Desktop — Known Limitations & Scope Boundaries (v1.0.0 Pilot)

This document records the transparent technical boundaries and pending hardware validations for **Print Easy Desktop v1.0.0** ahead of its single-shop beta pilot.

---

## 1. Pending Real-World Hardware & Clean-PC Validation
- **Physical Windows Printer Tests Pending**: Printer discovery, spooler monitoring, multi-format PDF/image/DOCX conversion, and Electron print submission passed all **46/46** automated tests (including Windows virtual printer tests and mocked fault/spooler simulations), **but have not yet been executed against physical inkjet/laser Xerox shop hardware**. Paper size fidelity, duplex long/short-edge alignment, colour vs B&W driver overrides, borderless margins, and real USB/paper-out spooler behavior must be verified on-site using [`REAL_WORLD_TEST_CHECKLIST.md`](./REAL_WORLD_TEST_CHECKLIST.md).
- **Clean Separate Windows 10/11 GUI Installation Pending**: The NSIS installer (`Print-Easy-Setup-1.0.0.exe`, `183,987,440` bytes) was built and verified for packaged server boot locally, but interactive GUI install/uninstall/upgrade testing on a separate clean Windows 10/11 machine without developer tools installed is pending on-site setup.

## 2. Unsigned Windows Installer (SmartScreen Warning)
- `Print-Easy-Setup-1.0.0.exe` is currently **unsigned** (no Authenticode OV/EV code-signing certificate embedded).
- Windows Defender SmartScreen will display *"Windows protected your PC"* on first installation unless signed (`CSC_LINK` / `CSC_KEY_PASSWORD`) or explicitly bypassed (*More info -> Run anyway*) by the pilot operator.

## 3. DOCX Printing Requires Separate LibreOffice Installation
- Print Easy does **not** bundle or silently download LibreOffice inside the installer.
- **PDF, JPG, JPEG, and PNG** work out of the box without external tools.
- **DOCX** printing requires **LibreOffice** (`soffice.exe`) installed separately on the shop PC (and configured via system `PATH` or `SOFFICE_PATH` in `/desktop/system`).
- If LibreOffice is missing, DOCX print jobs fail cleanly with installation guidance; additionally, exact DOCX page count cannot always be guaranteed prior to LibreOffice conversion (customers see an estimated 1-page baseline until server conversion renders the PDF and resolves actual pages).
- Complex Word documents using custom non-installed Windows fonts or intricate macros may experience minor layout shifts when rendered through LibreOffice headless conversion (default conversion timeout: `45 seconds`, max converted pages: `1000`).

## 4. Network & Mobile QR Connectivity Requirements
- **MongoDB Atlas Internet Dependency**: Print Easy Desktop stores shops, orders, files metadata, and print jobs in MongoDB Atlas (`print_easy`). If the shop loses internet access completely, new orders and order status updates cannot persist until internet returns (`503 Service Unavailable` with diagnostic recovery).
- **Customer Phone Connectivity (`NEXT_PUBLIC_APP_URL`)**:
  - When deployed in **Same-Wi-Fi / LAN mode** (`http://<LAN-IP>:3000`), customers must connect to the shop's Wi-Fi network, TCP port `3000` must be permitted in Windows Firewall, and the shop PC should have a static LAN IP / router DHCP reservation.
  - Customers on mobile cellular data (4G/5G) cannot reach a local LAN IP; remote/cellular submissions require exposing the shop server over HTTPS via a public domain or reverse tunnel configured in `NEXT_PUBLIC_APP_URL`.

## 5. Printing, Spooler & Document Scope Boundaries
- **Customer vs Owner Print Overrides**: On the mobile website (`/shop/[shopId]`), customers initially submit with standard **A4** paper size and core options; the shop owner can override Paper Size (`A4`, `A3`, `A5`, `Letter`, `Legal`), Orientation, Scaling, Margins, and Duplex modes before printing in Order Details (`/desktop/orders/[orderId]`).
- **Printer Capability Detection Depends on Windows Driver**: Capabilities (colour, duplex, paper sizes, borderless) are queried from Electron/Windows PowerShell (`Get-Printer` / PrintCapabilities). Drivers that omit standardized capability flags default conservatively and show `capabilitiesKnown: false` rather than fabricating unsupported options.
- **Spooler Uncertainty Requires Human Tray Inspection**: Windows print spoolers can remove completed or interrupted jobs from the queue without distinguishing paper output vs mid-USB reset. Print Easy marks indeterminate outcomes as **Uncertain** and intentionally blocks automatic retry so the owner checks the physical printer tray before confirming or retrying.
- **File Limits & Retention Policy**: Maximum **25 MB per file**, **10 files per order**, max **100,000,000 image pixels** (~100 MP) during image normalization. Expired files are eligible for cleanup after `DOCUMENT_RETENTION_HOURS` (`48 hours` default), **only** when their parent order is no longer active (`Completed` or `Rejected`).
- **Single-Shop-Per-Owner Model & Email Password Reset**: Each owner account manages one registered Xerox shop. Password reset links log to the server/logs unless `SMTP_HOST` credentials are explicitly configured in environment settings.
- **Strictly Offline Payments**: By design, there is **no** online checkout, Stripe/Razorpay integration, or automated UPI webhook verification. All Cash/UPI receipts rely on manual confirmation by the shop owner.
