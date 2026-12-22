# Contributing to Print Easy Desktop

Thank you for your interest in contributing to **Print Easy Desktop**! Print Easy helps local Xerox, printing shops, and internet cafes accept customer document uploads via QR code and manage printing and offline Cash/UPI payments cleanly on Windows.

---

## Core Project Rules (Must Read Before Coding)

Every pull request must preserve these core design invariants:

1. **Strictly Offline Payments Only**: Customers always pay **Cash or UPI physically at the shop counter**. Never add Stripe, Razorpay, PayPal, or any online checkout or payment-gateway SDK.
2. **Never Auto-Print**: Uploaded documents must require explicit shop-owner review/approval and an explicit Electron-initiated print action. Never allow normal browser tabs to trigger local printer hardware.
3. **Safe Spooler & Uncertain-Job Handling**: Never auto-retry `uncertain` print jobs and never mark an order `Completed` until every required `PrintJob` succeeds.
4. **Shop-Level Data & File Isolation**: Keep customer documents outside `public/`, enforce magic-byte/content validation, and verify shop ownership on every owner API route, file endpoint, and Socket.IO room.
5. **Never Commit Secrets or Test Data**: Never commit `.env.local`, `.env`, MongoDB URIs, JWT secrets, `.pfx`/`.p12` certificates, logs, or uploaded user documents.

---

## Development Setup

### Prerequisites
- **Node.js 20 LTS** (recommended) and **npm**
- **Windows 10/11 (64-bit)** for Electron desktop and Windows print spooler development
- **MongoDB Atlas** (or local MongoDB instance) for manual app runs *(automated test suites use ephemeral `mongodb-memory-server`)*
- **LibreOffice** *(optional, for `.docx` -> PDF print conversion testing)*

### Steps
1. Fork and clone the repository:
   ```bash
   git clone https://github.com/vanguruchetanreddy-dev/print-easy-desktop.git
   cd print-easy-desktop
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Copy `.env.example` to `.env.local` and fill in your local/dev MongoDB connection string and a random `JWT_SECRET` (>= 32 characters).
4. Start both the Next.js/Express/Socket.IO dev server and Electron desktop window:
   ```bash
   npm run dev
   ```

---

## Quality Checks & Testing

Before opening a pull request, verify TypeScript checks, linting, and automated suites:

```bash
npm run typecheck
npm run lint
npm run test:phase2
npm run test:phase3
npm run test:phase4
npm run test:phase5
npm run test:phase6
npm run test:phase7
npm run test:phase8
npm run test:phase9
npm run test:phase10
npm run test:phase11
npm run test:phase12
```

- Always use synthetic test fixtures (e.g., `cluster0.example.mongodb.net`), never real database hostnames, passwords, or customer PII.
- Do not disable or weaken existing tests, DPAPI protections, or Electron security flags (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`).

---

## Pull Request Process

1. Create a descriptive branch (`fix/spooler-status-check` or `feat/paper-size-filter`).
2. Keep changes focused, modular, and TypeScript-strict.
3. Update relevant documentation under `docs/` or `README.md` if behavior, environment variables, or setup changes.
4. Clearly distinguish in your PR description between:
   - Automated unit/integration tests executed
   - Windows virtual/UI checks executed
   - Real physical printer verification *(only report if actually tested on physical hardware)*

---

## Reporting Bugs & Suggesting Features

- For general bugs or feature ideas, open a GitHub Issue with reproduction steps, Windows/Node versions, and scrubbed logs (removing any URIs or tokens).
- For security vulnerabilities, see [`SECURITY.md`](./SECURITY.md).
