# Scratchpad — Short-Term

Temporary working context. **Clean up aggressively — delete when resolved.**

## Current Work

- **App update schedule** — #135: `src/lib/updateSchedule.ts` replaces the 6-hour `setInterval` — wall-clock tick, 4 h interval, failed checks retried from 5 min (doubling), a check when the panel is shown or focused with an answer older than 1 h (also while an update is known since #170), `online` retries a failure, a 1-minute startup fallback without a first snapshot (`docs/RELEASES.md`). Linux gates only; whether WebView2 fires `visibilitychange` / `focus` on tray show is unverified on Windows. (2026-12-07)

## Open Questions

_(none)_
