# Print Easy Desktop v1.0.0 — Release Notes

## Highlights
- **End-to-End Offline Xerox Workflow**: Customer QR mobile upload (`PDF`, `JPG`, `JPEG`, `PNG`, `DOCX`), real-time Socket.IO shop dashboard & customer order tracking, owner review/approval, strict offline Cash & UPI payment recording, and Windows desktop printing.
- **Multi-Format Printing Engine**: Direct PDF validation, aspect-ratio-preserving image conversion (`sharp` + `pdf-lib` with PNG white background flattening and decompression pixel caps), and headless LibreOffice DOCX adapter (`CONVERSION_TIMEOUT` & blank-PDF rejection).
- **Advanced Print Controls & Spooler Verification**: Supports `A4`, `A3`, `A5`, `Letter`, `Legal`, Portrait/Landscape, B&W/Colour, Single/Double Long-Edge/Short-Edge, copies (`1–500`), custom page ranges, scaling (`Fit`, `Actual`, `Fill`), and margins (`Default`, `Custom`, driver-verified `Borderless`). Two-stage spooler monitoring prevents unverified completion and guards uncertain jobs.
- **Windows Packaging & Security**: Per-user NSIS installer (`Print-Easy-Setup-1.0.0.exe`), Windows DPAPI encrypted credential storage (`safeStorage`), secret-scrubbed logs, external `%APPDATA%\Print Easy` storage, SHA-256 verified backup/restore tooling, and crash recovery.

## Important Upgrade & Deployment Notes
- Existing installers upgrade into `%LOCALAPPDATA%\Programs\Print Easy\` while preserving `%APPDATA%\Print Easy\` storage, DPAPI config, and logs.
- Install LibreOffice separately on Windows if `.docx` printing is needed (`SOFFICE_PATH` supported in `/desktop/system`).
- Current v1.0.0 NSIS installer is unsigned; see `docs/PRODUCTION_RUNBOOK.md` for Authenticode signing steps.
