# OIDC feasibility spike — implementation gate

Status: BLOCKED on pinned-runtime execution. No production authentication behaviour has been changed. This is not a completed OIDC implementation.

## Repository inspection

- Base inspected: `c6ae347a6ad0c4f1563e10d1030d9da6ec093074`.
- `pocketbase.version` pins stock 0.43.1. The upstream project has moved from GitHub to ganigeorgiev.com/pocketbase/pocketbase; the old GitHub v0.43.1 ref cannot be fetched.
- `core_config.js` permits password/OTP only, configured through AUTH_METHODS; its current MFA validation requires both. `core_boot.pb.js` sets the shared auth token lifetime. `core_auth.pb.js` rotates token keys for suspension, deletion and role changes, and rejects refresh for inactive users.
- `1700000000_core_base.js` disables native OAuth2 initially and enforces invite-only user creation. Native OAuth linking/provisioning must not sidestep those restrictions.
- `useAuth.ts` performs sliding refresh at startup and periodically; this must not accidentally invalidate valid nonrenewable tokens or extend the OIDC trust window.
- Pinned public Go API documents NewStaticAuthToken as non-refreshable with a custom duration: https://pkg.go.dev/ganigeorgiev.com/pocketbase/pocketbase@v0.43.1/core#Record.NewStaticAuthToken . JS API: https://pocketbase.io/docs/js-records/ . This is source/documentation evidence, not a runtime test.

## Run the first runtime probe

From a disposable checkout with the exact pinned stock binary:

```sh
PB_BIN=/absolute/path/to/pocketbase node --test scripts/oidc-session-spike.mjs
```

Or with the pinned image already installed, use the existing harness without PB_BIN. No provider, live accounts or Mailpit needed. The script creates a throwaway database and copies core hooks into a temporary directory. A test-only superuser-protected route mints a 15-second static token. Never add that route to production hooks.

Probe checks: native record access, absolute expiry, native refresh, file-token issuance, an already-open protected realtime subscription, unaffected ordinary password refresh, local suspension. It does not check actual OAuth issuance, MFA, protected-file download or every native endpoint; those remain mandatory.

## Gate status

| Gate | Status |
|---|---|
| G1 OIDC protocol | Pending mock IdP and pinned runtime |
| G2 Provisioning/linking | Pending native path interception tests |
| G3 Bounded token | Primitive documented; isolated runtime probe added, not executed |
| G4 MFA | Pending final token issuance and multi-step tests |
| G5 Enforcement | Partial probe added, not executed; actual file access, batch and all protected APIs remain |
| G6 Provider credential confidentiality | Pending inspection and mock IdP response/log tests |
| G7 Configuration lifecycle | Pending implementation feasibility |

The authoring environment has no PocketBase binary or Docker and cannot resolve github.com for a local clone/download. Do not interpret that limitation as proof that the runtime gates fail. No CI result or live-provider test is claimed.

If static auth tokens pass G3 but already-open realtime or derivative file credentials outlive them, investigate supported narrow hooks before any session registry or custom binary. Do not silently reduce security to browser-only expiry. Per pbb_oidc.md, full implementation is gated until the required proof exists; keep native OAuth disabled until then.
