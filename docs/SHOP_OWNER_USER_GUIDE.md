# Print Easy Desktop — Shop Owner Daily User Guide

Welcome to **Print Easy Desktop**. Customers scan your counter QR code on their phone, upload their documents, and send print requests directly to your computer. **Customers never pay online** — they always pay you **Cash or UPI at your counter**.

---

## 1. Starting Your Shop in the Morning

1. Double-click the **Print Easy** icon on your Windows Desktop.
2. Log in with your shop email and password if asked.
3. Glance at the top bar to check two indicators:
   - **Live Orders / Connected (Green Wi-Fi badge)**: Your shop is connected in real time. New customer orders will pop up automatically with a notification sound (you can mute/unmute the bell/speaker icon anytime).
   - If the top bar shows **Offline / Reconnecting**, check your shop's internet connection and click **Reconnect** (or check **System & Setup** if the database alert appears).
4. Make sure your physical printer is powered on, loaded with A4 paper, and has no Windows error lights.

---

## 2. How Customers Send Orders (What to Tell Walk-In Customers)

1. Point the customer to your printed **Print Easy QR Poster** on the counter.
2. Tell them: *"Scan this QR code with your phone camera, upload your PDF/photo/document, choose B&W or Colour and copies, and tap Submit."*
3. **They do not need to install any app** and **they will not be asked for online payment**.
4. Once they submit, they get an **Order ID** (for example `ORD-...`) on their phone so they can track status live.

---

## 3. Receiving & Reviewing Incoming Orders

1. When a customer submits an order, a desktop notification appears and the **Dashboard** (`/desktop`) updates automatically.
2. Click **Orders** in the left menu (or click the new order row) to open the order details.
3. Inside **Order Details**:
   - Check the **Customer Name** and **Mobile Number**.
   - Click **Preview** next to any PDF/image file to visually check what is inside before wasting paper, or **Download** if you want to inspect a DOCX locally.
   - Check the customer's requested settings (**Copies**, **B&W or Colour**, **Single or Double-sided**, **Page Range**, **Paper Size**) and **Estimated Price**.

---

## 4. Approving or Rejecting an Order

Print Easy **never prints anything automatically**. You are always in full control.

- **To Accept**: Click **Approve Order** and confirm. The order moves to **Approved** and is ready for printing.
- **To Decline**: If a file is blank, unreadable, corrupt, or the customer cancels, click **Reject Order**, enter a clear short reason (at least 3 characters, e.g., *"File is blank"* or *"Customer cancelled"*), and confirm. The customer's tracking screen updates immediately.

---

## 5. Printing an Approved Order Safely

You can print directly from **Order Details** or from **Print Queue** in the left menu:

1. Open an **Approved** order (or go to **Print Queue** -> **Approved Orders Ready to Print**).
2. Select your **Printer** (your saved Shop Default printer is pre-selected, or pick a secondary colour/A3 printer just for this job without changing your default).
3. Review or adjust the **Print Settings**:
   - **Paper Size**: A4, A3, A5, Letter, or Legal *(only sizes supported by your printer work properly)*
   - **Orientation**: Portrait or Landscape
   - **Colour / B&W**: Black & White or Colour
   - **Sides**: Single-sided, Double-sided Long Edge, or Double-sided Short Edge
   - **Copies** & **Page Range** (e.g., `all`, `1-5`, `2,4`)
   - **Scaling**: Fit to Page, Actual Size, or Fill Page
   - **Margins**: Default, Custom, or None *(if borderless is supported)*
4. Click **Queue & Print**.
   - For `.jpg`, `.jpeg`, `.png`, or `.docx` files, Print Easy first converts the document into a clean PDF, verifies its page count, and sends it to Windows.
5. Watch the job card in **Print Queue**:
   - **Queued / Printing**: Sent to your Windows printer.
   - **Completed (Green)**: Spooler confirmed completion. When **all files** in an order complete, the order automatically moves to **Completed**.
   - **Failed (Red)**: Printing did not finish (for example: printer offline, USB unplugged, paused printer, paper out, or LibreOffice missing for DOCX). Fix the printer issue first, then click **Retry Print**.

### What Does "Uncertain — Check Printer Tray" Mean? (Important!)
Sometimes Windows clears a print job from its spooler queue before telling Print Easy whether paper actually came out (for example, if a USB cable flickered or the printer reset mid-job).
- Print Easy will **NEVER** automatically print an **Uncertain** job again, so you do not waste ink or double-print 100 pages!
- **Look at your physical printer output tray first:**
  - **If the pages printed fine**: Click **Confirm Printed Physically** and confirm the prompt.
  - **If the pages did NOT come out**: Click **Retry Print (After Checking Tray)** and confirm the prompt to send it safely again.

---

## 6. Collecting Cash / UPI Payment

Payment status (**Unpaid / Paid**) is tracked separately from Printing (**Approved / Printing / Completed**), so you can collect payment before or after printing according to your shop's policy.

1. When the customer pays you at the counter (cash in hand or scanning your shop's personal UPI QR sticker):
2. Open the order inside **Orders** -> click the order.
3. Choose **Cash** or **UPI**.
4. Click **Confirm Payment Received** (and confirm the prompt).
5. The order badge turns **Paid** and today's Cash / UPI revenue counters on the **Dashboard** update automatically.
6. Keep an eye on the **Unpaid Orders** card on your Dashboard so no customer leaves without paying!

---

## 7. Updating Prices, Shop Info, or Your QR Poster

- **Prices**: Open **Pricing Config** in the left menu to update per-page B&W, Colour, Photocopy, Spiral Binding, Lamination, or Scanning prices anytime. New orders automatically use your updated prices.
- **Shop Name / Phone / Address**: Open **Shop Settings** in the left menu.
- **QR Poster**: Open **QR Code** in the left menu to re-download the PNG, download a fresh A4 PDF poster, or print another poster.
- **Printers**: Open **Printers** in the left menu whenever you plug in a new printer or switch which printer is your default.

---

## 8. Quick Fixes for Common Shop Problems

| What Happened | What to Do |
|---|---|
| **Phone cannot open the QR link** | Make sure the customer's phone is on the **same shop Wi-Fi** (unless using a public domain). Open **QR Code** in the app and check if there is a yellow **localhost** warning — if so, follow the IP instructions in **System & Setup**. |
| **Customer gets an error on `.docx` file** | Verify **LibreOffice** is installed on the computer. Open **System & Setup** -> check **LibreOffice Status** -> click **Browse** to select `soffice.exe` if needed. Ask customer to export as **PDF** from Word/Google Docs if urgent. |
| **Printer says Offline or Paused** | Turn the printer off/on, check USB/Wi-Fi cable, clear any paper jam, open Windows **Printers & scanners** -> **Open print queue** -> uncheck **Pause Printing**, then click **Refresh Printers** in Print Easy. |
| **New orders not popping up** | Check the Wi-Fi indicator at the top right of Print Easy. Click **Reconnect** or press **Refresh** on Dashboard/Orders. |
| **App asks for MongoDB connection** | Open **System & Setup**, verify internet works, click **Test Connection**, and click **Save & Apply Securely** -> **Restart Server**. |
| **Closing the shop at night** | Finish all active print jobs, confirm **Cash/UPI** payments are marked **Paid**, then close the Print Easy window normally (`X`). Do **not** force-kill during active printing. |
