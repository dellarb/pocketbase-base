# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Developers** who fork the base to build invite-only PocketBase apps and merge its tagged releases. They replace branding, nav and routes in app-owned files and expect core UI not to fight them.
- **Invited end users** of those apps: sign in (password, magic link, optional SSO, optional email-code MFA) and manage their own settings.
- **App admins** who invite users and manage accounts and roles from the Accounts page. An app admin is not a PocketBase superuser.

## Product Purpose

A lean, maintained foundation for PocketBase apps: invite-only users, password and magic-link sign-in, optional OIDC single sign-on, optional email-code MFA, sliding sessions, a role ladder, an admin accounts page and an audit trail, shipped in one container (PocketBase plus React/Vite/TypeScript). Success is a developer getting a secure, working auth-and-accounts shell in minutes and building only their app on top.

## Positioning

A small, mergeable core with a strict core/app ownership boundary: apps edit only app-owned files and adopt upstream releases by merge. It also runs on a bare stock PocketBase binary.

## Operating Context

- Core UI lives in `frontend/src/core/**`; apps contribute `frontend/src/app.config.ts`, `frontend/src/app/**` and `frontend/public/brand/`.
- Core adds Home, Settings and (for admins) Accounts; the role ladder is server-authoritative and the frontend only maps roles to UI.
- Invites, magic links, MFA codes and resets are emailed; mail is configured in the PocketBase dashboard.

## Capabilities and Constraints

- Core files are prefixed `core_*` / live under `core/`; do not edit them to change an app.
- Security-relevant trust settings are env-only and never editable from the admin UI.
- The app must stay usable when a dependency (for example an SSO provider) is down.
- Keep the repo platform-neutral: no hosting-product names, client names or private registry details in tracked files.
- Undecided: visual world and component language (not yet established).

## Brand Commitments

None for the base. It is brand-neutral and apps brand it through `app.config.ts` and `/brand/logo.svg`.

## Evidence on Hand

Architecture manual `docs/pocketbase-base.md` and deploy guide `docs/production.md`. No testimonials, customers or benchmarks exist; do not invent any.

## Product Principles

1. Neutral and themable: core UI must take an app's branding without edits to core files.
2. Secure by default, legible when it fails: clear states for sign-in, MFA, invite and expired-link flows.
3. Server is authoritative; the UI reflects roles, never enforces them.
4. Small surface: ship the essentials of auth and accounts, leave product features to the app.

## Accessibility & Inclusion

No specific standard was required; apply sensible defaults (keyboard operation, visible focus, adequate contrast, labelled forms).
