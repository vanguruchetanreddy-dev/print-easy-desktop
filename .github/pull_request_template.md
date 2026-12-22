## Summary

<!-- Briefly describe what this pull request changes and why. -->

Closes #

## Type of Change

- [ ] Bug fix (non-breaking change fixing an issue)
- [ ] New feature (non-breaking change adding functionality)
- [ ] Documentation update
- [ ] UI / UX improvement
- [ ] Build, dependencies, or tooling update

## Core Project Invariants Checklist

Confirm your changes preserve all required Print Easy Desktop guardrails:

- [ ] Payments remain strictly offline (**Cash / UPI at the shop counter**); no online payment SDKs or checkout flows were added.
- [ ] Documents are never printed automatically without explicit shop-owner approval and print execution inside Electron.
- [ ] Spooler safety is preserved (`uncertain` print jobs are never auto-retried; orders only complete when every required job completes).
- [ ] Uploaded documents remain outside `public/` and strictly scoped by authenticated shop ownership.
- [ ] Electron security settings remain intact (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`).
- [ ] No secrets, `.env.local` values, MongoDB credentials, certificates, or real customer documents are included.

## Testing & Verification

List every check you ran and clearly separate automated/mocked verification from physical hardware testing:

- [ ] `npm run lint` passed (`0` errors)
- [ ] `npm run typecheck` passed
- [ ] Relevant `npm run test:phase*` automated suite(s) passed (list below)
- [ ] `npm run build` passed *(if applicable)*
- [ ] Tested interactively in Windows desktop (`npm run dev`)
- [ ] Tested on a real physical Windows printer *(check only if physically tested on hardware; list printer model & driver below)*

**Verification Details (tests run / hardware model if tested):**

## Screenshots (if UI changed)

<!-- Attach screenshots with zero real customer data, phone numbers, or credentials visible. -->
