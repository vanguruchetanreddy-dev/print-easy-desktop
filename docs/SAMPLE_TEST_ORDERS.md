# Print Easy Desktop — Sample Real-World Pilot Test Orders

Use these scripted test orders during on-site supervised setup to verify every supported document format, print option, validation rule, offline payment flow, and hardware error recovery path.

> [!IMPORTANT]
> **Keep Test Data Out of Live Shop Totals:** Set **Database Name** in **System & Setup** (`/desktop/system`) to `print_easy_pilot_rehearsal` while running these scenarios. Switch back to `print_easy` cleanly before real customers scan your counter QR code.

---

## Scenario Matrix

### Test 1 — Standard PDF Printing (Single-Sided B&W)
- **Customer Inputs**: Name `"Pilot PDF Test"`, Mobile `"9000000001"`
- **File**: 2-page A4 text/invoice `.pdf` (under `2 MB`)
- **Customer Preferences**: `Black & White`, `Single-sided`, `1 copy`, `All pages`, `A4`
- **Owner Desktop Steps**:
  1. Confirm live Socket.IO toast + sound appear on Dashboard.
  2. Open Order Details -> click **Preview** to verify PDF pages render cleanly -> click **Approve Order**.
  3. Print via Shop Default printer -> observe `PrintJob` status (`queued` -> `printing` -> `completed`) and parent order moving to **Completed**.
  4. Record payment manually as **Cash** -> confirm **Paid** badge and Dashboard **Cash Collections** increment.
- **Expected Physical Output**: Crisp 2-page A4 monochrome printout matching preview, zero extra blank pages.

### Test 2 — JPG and PNG Image Printing (Portrait, Landscape & Transparency)
- **Customer Inputs**: Name `"Pilot Image Mix"`, Mobile `"9000000002"`
- **Files (Multi-file order)**:
  - File A: High-res portrait `.jpg` photo
  - File B: Transparent-background `.png` logo/diagram (or landscape `.png` screenshot)
- **Owner Desktop Steps**:
  1. Approve order.
  2. In Order Details / Print Queue, print File A with **Scaling: Fit to Page** and File B with **Scaling: Actual Size** (or **Fill Page** on a follow-up test).
  3. Confirm **2 independent PrintJob records** appear and parent order stays **Printing** until **both** jobs finish **Completed**.
- **Expected Physical Output**: Aspect ratio preserved with zero stretched faces/text; transparent `.png` renders on a clean white background (no solid black box).

### Test 3 — DOCX Document Printing (With & Without LibreOffice)
- **Customer Inputs**: Name `"Pilot DOCX"`, Mobile `"9000000003"`
- **File**: Formatted `.docx` resume or letter (bold headings, table, 2 pages)
- **Sub-Case A (LibreOffice NOT installed)**:
  - Attempt to print -> confirm Print Easy fails cleanly with explicit LibreOffice missing instructions instead of silently printing garbage or marking the order Completed.
- **Sub-Case B (LibreOffice installed / `SOFFICE_PATH` configured)**:
  - Click **Retry Print** (or submit fresh order) -> confirm conversion resolves exact page count, writes converted PDF, and prints formatted pages faithfully.
- **Expected Physical Output**: Headings, bullet points, and tables align closely with Word formatting; no blank page.

### Test 4 — Multiple Copies & Custom Page Range
- **Customer Inputs**: Name `"Pilot MultiCopy"`, Mobile `"9000000004"`
- **File**: 5-page numbered `.pdf` (`Page 1` through `Page 5` visible in headers)
- **Customer / Owner Settings**: `Copies: 3`, `Page Range: 1-2, 5`
- **Owner Desktop Steps**:
  1. Verify mobile Order Summary calculates price based on selected pages (`3` unique pages x `3` copies = `9` billed page-sides).
  2. Approve and print -> verify physical stack count.
- **Expected Physical Output**: Exactly `9` printed sheets (3 copies each of pages `1`, `2`, and `5`; pages `3` and `4` omitted).

### Test 5 — Colour vs Black-and-White Printing
- **Customer Inputs**: Name `"Pilot Color BW"`, Mobile `"9000000005"`
- **File**: Colour brochure `.pdf` or `.jpg`
- **Owner Desktop Steps**:
  1. Print Test 5A with `Black & White` selected.
  2. On a colour-capable printer, print Test 5B with `Colour` selected and mark payment as **UPI**.
  3. On a monochrome-only printer, confirm Print Easy / driver does not fabricate colour capability and displays monochrome guidance accurately.
- **Expected Physical Output**: Test 5A outputs grayscale; Test 5B outputs full colour when supported by hardware.

### Test 6 — Duplex (Double-Sided) Printing
- **Customer Inputs**: Name `"Pilot Duplex"`, Mobile `"9000000006"`
- **File**: 4-page portrait `.pdf` (or 2-page landscape `.pdf` for Short-Edge check)
- **Owner Desktop Steps**:
  1. Confirm printer capabilities in `/desktop/printers` report Duplex support accurately.
  2. Print portrait test with `Double-sided (Long-Edge)` (`double_long`).
  3. *(Optional if Short-Edge supported)* Print landscape test with `Double-sided (Short-Edge)` (`double_short`).
- **Expected Physical Output**: 2 physical sheets printed front-and-back, reading right-side up when turning pages normally without upside-down back pages.

### Test 7 — Invalid, Spoofed, Empty & Oversized Files (Negative Tests)
- **Customer Phone Steps** (on `/shop/[shopId]`):
  1. Rename a `.txt` or `.exe` file to `fake.pdf` and try uploading -> confirm upload rejection (`400`/client validation) with clear error message; zero corrupted jobs created.
  2. Try uploading a `0-byte` empty PDF or corrupted image -> confirm rejection and clean temp-file cleanup.
  3. Try selecting a `> 25 MB` file or `> 10` files in one order -> confirm client validation blocks upload before wasting bandwidth.
  4. Test rejecting a submitted order as Shop Owner (`Reject Order`, reason: `"Low resolution scan — please re-upload"`) -> verify customer tracking page `/track/[orderId]` immediately shows **Rejected** with the reason.

### Test 8 — Printer Offline, Mid-Job Pause & Uncertain Job Recovery
- **Part A — Offline / Paused Printer**:
  1. Unplug the printer USB cable (or turn off Wi-Fi / set **Pause Printing** in Windows queue).
  2. Click **Refresh Printers** in `/desktop/printers` -> confirm printer shows unavailable/offline or paused status clearly.
  3. Attempt to print an Approved order -> verify job records **Failed** with actionable error message and **parent order does NOT become Completed**.
  4. Reconnect printer / unpause -> click **Retry Print** -> verify clean physical output and completion.
- **Part B — Mid-Print Disconnect / Uncertain Spooler Guard**:
  1. If USB is disconnected or Electron terminates mid-spool (`End Task` during active `printing`) -> relaunch Print Easy Desktop.
  2. Open `/desktop/print-queue` -> confirm affected job is marked **Uncertain** (and **never auto-reprinted**).
  3. Inspect physical printer tray:
     - If paper came out completely -> test **Confirm Printed Physically**.
     - If tray is empty -> test **Retry Print (After Checking Tray)** to finish safely without unintended duplicates.
