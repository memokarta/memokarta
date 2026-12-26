# Frontend

- Show errors and warnings in accessible, localized snackbars. Keep recovery actions such as retry or conflict resolution in the snackbar. Do not put errors or warnings inline, in banners, or in native alerts.
- Use a localized full-page recovery screen when the route itself cannot be displayed, such as a missing page, denied access, or a service outage before the first successful response. Offer a useful way back or a retry. Never replace usable content with a failure page for a transient refresh error.
- Never display loading, connecting, reconnecting, or similar progress labels in any language. Use layout-matched shimmer placeholders when content is first requested. Respect reduced motion.
- Keep the last successful data visible during refreshes and recoverable failures. Clear protected data when access is lost and never carry data across accounts, workspaces, or unrelated resources.
- Apply edits optimistically and reconcile them with the server. Roll back failed changes or preserve an unsaved draft for retry. Wait for confirmation before granting access or showing server-issued credentials.

# Verification

- After editing Rust files, run `cd backend && cargo fmt --all --check && cargo clippy --locked --all-targets -- -D warnings`.
- After editing frontend or proto files, run `pnpm check`.
- Before pushing or finishing a larger change, run `just check`.
