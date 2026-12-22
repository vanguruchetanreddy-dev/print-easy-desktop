# Security Policy

## Supported Versions

Security fixes are prioritized for the latest release line:

| Version | Supported |
|---|---|
| `1.0.x` | Yes |
| `< 1.0.0` | No |

---

## Reporting a Vulnerability

**Please do NOT open public GitHub issues for suspected security vulnerabilities.**

If you discover a security vulnerability (for example: authentication bypass, cross-shop order or file exposure, path traversal, Electron IPC privilege escalation, upload validation bypass, or credential leakage), please report it privately:

- **Contact**: Submit a private report through GitHub Private Vulnerability Reporting (**Security → Report a vulnerability**) on [the repository](https://github.com/vanguruchetanreddy-dev/print-easy-desktop) when that feature is enabled.
- **Include**:
  - Clear description of the vulnerability and potential impact
  - Step-by-step reproduction instructions or proof-of-concept
  - Affected files, API endpoints, or Electron IPC channels
  - Any suggested remediation if known

### Response Expectations
- **Acknowledgment**: Within 3–5 business days
- **Triage & Assessment**: Maintainers will validate severity and reproduce cleanly
- **Fix & Disclosure**: Coordinated fix release before public advisory details are published

---

## Security Architecture & Boundaries

Contributors and operators should respect these core security invariants in Print Easy:

1. **Credential Storage**: Production desktop deployments encrypt `MONGODB_URI` and auto-generated `JWT_SECRET` using Windows DPAPI (`electron.safeStorage`) outside the install directory (`%APPDATA%\Print Easy\config\secure-config.json`). Never expose secrets to renderer JavaScript, logs, backups, or Git.
2. **Authentication & Authorization**: Owner sessions use bcrypt-hashed passwords and HTTP-only JWT cookies. Every owner API route and Socket.IO `shop:<shopId>` room enforces shop ownership isolation.
3. **Private Document Storage**: Customer uploads are stored outside `public/` (`STORAGE_DIR`, `storage/uploads/`, and `storage/converted/`), verified by file content/magic-byte inspection, constrained by size (`MAX_FILE_SIZE_MB=25`) and order limits (`MAX_FILES_PER_ORDER=10`), and guarded against path traversal.
4. **Electron Isolation**: `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true` remain enabled, with strict Zod/runtime validation on IPC payloads and origin checks in `will-navigate` / `setWindowOpenHandler`.
5. **No Automatic Printing & Offline Payments Only**: Printing must only execute through explicit owner action inside Electron, and no online payment keys or checkout flows exist anywhere in the codebase.
