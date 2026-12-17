# OIDC native session feasibility

Superseded scope: see [OIDC V1 implementation status](oidc-implementation-status.md). Pinned runtime testing remains outstanding.

Run the native nonrenewable bearer expiry, refresh and local suspension probe:

```sh
PB_BIN=/absolute/path/to/pocketbase node --test scripts/oidc-session-spike.mjs
```

Set `PBB_OIDC_STRICT_CHANNELS=1` to additionally explore native protected-file token and already-open realtime subscription lifetimes. These two tests are no longer requirements for the lean candidate; their outcomes must inform app-specific suitability. The probe does not validate actual OAuth, MFA, provider credential handling or full application behaviour. No runtime execution is claimed.
