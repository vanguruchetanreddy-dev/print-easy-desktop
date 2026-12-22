# Print Easy Desktop — Pilot Issue & Bug Log

Use this structured log during supervised pilot testing and early shop operation to track every bug, driver quirk, UX confusion point, or reliability incident.

> [!CAUTION]
> **Security Rule:** Never paste MongoDB connection strings, passwords, JWT tokens, customer mobile numbers, or uploaded document contents into this issue log. Attach scrubbed log excerpts from `%APPDATA%\Print Easy\logs\app.log` only after verifying zero secrets appear.

---

## Severity Definitions

| Severity | Definition | Required Action |
|---|---|---|
| **P0 — Critical / Blocker** | Data loss, double-printing without warning, wrong file printed, security/cross-shop leak, crash on startup/print, or shop completely unable to process orders. | **Stop live traffic immediately.** Roll back or hotfix before resuming pilot. |
| **P1 — High / Major** | Core feature fails without clean workaround (e.g., DOCX fails with LibreOffice installed, duplex inverted on shop printer, Socket.IO drops silently, payment miscalculation). | Fix or apply documented workaround within same day before unattended use. |
| **P2 — Medium / Minor** | Recoverable UI glitch, confusing button label, slow conversion on valid file, or edge-case validation message unclear. | Queue for next beta patch (`v1.0.x`); owner continues with workaround. |
| **P3 — Low / Enhancement** | Cosmetic spacing issue, nice-to-have filter/shortcut, or feature request for post-pilot roadmap. | Track in backlog after pilot sign-off. |

---

## Summary Index

| Issue ID | Date Reported | Severity | Area | Short Summary | Status | Owner |
|---|---|---|---|---|---|---|
| `PILOT-001` | *(example)* | `P2` | `Example Only` | *(Template row — replace with real pilot findings)* | `Template` | `-` |

---

## Detailed Issue Template (Copy for Each New Issue)

```markdown
### Issue ID: PILOT-XXX
- **Date & Time Discovered**: YYYY-MM-DD HH:MM
- **Reported By**:
- **Severity**: [ P0 | P1 | P2 | P3 ]
- **Status**: [ Open | Investigating | Workaround Active | Fixed in vX.Y.Z | Verified Closed ]
- **Component / Screen**: (e.g., QR / Mobile Upload / Order Details / Print Queue / Windows Printer / LibreOffice / MongoDB / Backup)
- **Environment**:
  - Windows Version:
  - App Version: Print Easy Desktop v1.0.0
  - Printer Model & Driver:
  - File Format / Size (if printing issue):

#### Description
Clear summary of what happened vs what was expected.

#### Steps to Reproduce
1.
2.
3.

#### Actual Behavior & User-Facing Error Message
Paste exact screen error or scrubbed log lines (NO credentials or personal customer data).

#### Impact on Shop Operations
Could customers still submit orders? Did paper waste occur? Was a workaround available?

#### Resolution / Workaround & Verification
- **Immediate Workaround**:
- **Permanent Fix Commit / Build**:
- **Verified On**: (Automated test + physical hardware check date)
```
