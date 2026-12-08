/// <reference path="../pb_data/types.d.ts" />
// CORE FILE (pocketbase-base). Do not edit in an app.
//
// On `serve` boot, after migrations:
//   1. validate the environment (core_config.js) — refuse to start on any error
//   2. sync users.role select values to the app_config.js ladder
//   3. apply settings from env: app name/URL, sender, SMTP, rate limits,
//      superuser IP allowlist, trusted proxy headers
//   4. apply auth config to `users`: password/OTP, MFA rule, token lifetime,
//      mail templates; superuser MFA per SUPERUSER_MFA (default off)
//   5. bootstrap the first app admin, once (persistent marker in core_meta);
//      never takes over an existing account unless BOOTSTRAP_RECOVERY=1
//
// Other CLI commands (superuser, migrate) load hooks too; they skip all of this
// so a maintenance command never fails on, or mutates via, serve-time config.

onBootstrap((e) => {
  e.next()

  if (($os.args || []).indexOf("serve") === -1) return

  const roles = require(`${__hooks}/core_roles.js`)
  const lib = require(`${__hooks}/core_lib.js`)
  const cfg = require(`${__hooks}/core_config.js`).read()
  const app = e.app

  // `serve` applies migrations only after onBootstrap, and everything below
  // needs the schema. Applying them here first is what serve would do next;
  // already-applied migrations are skipped.
  app.runAllMigrations()

  const settings = app.settings()
  // Mail can come from env (SMTP_*) or from the settings saved in /_/. The
  // dashboard is the normal place to configure it; env only overrides when it
  // actually says something, so a UI-configured install survives a restart.
  const smtpEnv = !!cfg.smtp.host
  const smtpReady = smtpEnv || settings.smtp.enabled
  if (cfg.smtpRequired && !smtpReady) {
    cfg.errors.push("SMTP is not configured: set it in /_/ (Settings > Mail settings), or via SMTP_HOST/SMTP_SENDER_ADDRESS, or SMTP_REQUIRED=0 for dev/tests")
  }
  if (cfg.superuserMfa === "on" && !smtpReady) {
    cfg.errors.push("SUPERUSER_MFA=on needs working SMTP: set it in /_/ or via SMTP_HOST (codes could not be delivered)")
  }
  if (!cfg.encrypted) {
    console.warn("pocketbase-base: PB_ENCRYPTION_KEY is not set; stored settings (e.g. the SMTP password) are not encrypted")
  }
  if (cfg.errors.length) {
    throw new Error("pocketbase-base: refusing to start:\n  - " + cfg.errors.join("\n  - "))
  }
  if (cfg.production && cfg.mfa === "off") {
    console.warn("pocketbase-base: AUTH_MFA=off in production; consider all (or at least admin)")
  }
  if (cfg.production && cfg.superuserMfa === "off") {
    console.warn("pocketbase-base: SUPERUSER_MFA=off: the superuser API is protected by SUPERUSER_IPS" +
      (cfg.proxyHeaders.length ? " and " + cfg.proxyHeaders.join(",") : "") + " only. Keep /_/ blocked at the proxy")
  }
  if (cfg.production && cfg.superuserIPs.length && !cfg.proxyHeaders.length) {
    console.warn("pocketbase-base: SUPERUSER_IPS is set without TRUSTED_PROXY_HEADERS; if a proxy sits in front," +
      " the allowlist sees the proxy's IP (or nothing useful). Set both, or neither")
  }

  // --- 2. role ladder ------------------------------------------------------
  const users = app.findCollectionByNameOrId("users")
  // Populate the type-specific auth options (otp, mfa, templates) for editing.
  users.unmarshalJSON(users.marshalJSON())
  const values = roles.values()
  const roleField = users.fields.getByName("role")
  const stray = app.findRecordsByFilter(
    "users",
    values.map((_, i) => `role != {:r${i}}`).join(" && "),
    "", 5, 0,
    values.reduce((acc, v, i) => { acc["r" + i] = v; return acc }, {}),
  )
  if (stray.length) {
    throw new Error("pocketbase-base: refusing to start: users hold roles missing from app_config.js: " +
      stray.map((u) => u.getString("email") + "=" + u.getString("role")).join(", "))
  }

  // --- 3. settings ----------------------------------------------------------
  const meta = settings.meta
  meta.appName = cfg.appName
  meta.appURL = cfg.publicUrl
  // Sender: env wins when given, otherwise whatever /_/ holds (untouched).
  if (cfg.senderAddressFromEnv) meta.senderAddress = cfg.senderAddress
  if (cfg.senderNameFromEnv) meta.senderName = cfg.senderName
  // SMTP: env wins when SMTP_HOST is set; otherwise leave the dashboard values
  // exactly as they are (this is the normal case).
  if (smtpEnv) {
    settings.smtp.enabled = true
    settings.smtp.host = cfg.smtp.host
    settings.smtp.port = cfg.smtp.port
    settings.smtp.username = cfg.smtp.username
    settings.smtp.password = cfg.smtp.password
    settings.smtp.tls = cfg.smtp.tls
  }
  settings.rateLimits.enabled = cfg.rateLimits === "on"
  // Superuser API (and /_/) only from these IPs; empty = anywhere (dev only:
  // production requires a list). Real client IPs need the proxy headers below.
  settings.superuserIPs = cfg.superuserIPs
  // Only trust a header your proxy sets; the rightmost IP is the one the proxy
  // appended, so a client cannot forge it.
  settings.trustedProxy.headers = cfg.proxyHeaders
  settings.trustedProxy.useLeftmostIP = false
  // PocketBase's defaults cover "*:auth", "*:create" and the API as a whole;
  // add tighter limits for the endpoints that send mail.
  const extra = [
    { label: "*:requestOTP", maxRequests: 3, duration: 60 },
    { label: "*:requestPasswordReset", maxRequests: 3, duration: 60 },
    { label: "*:requestVerification", maxRequests: 3, duration: 60 },
  ]
  const have = settings.rateLimits.rules.map((r) => r.label)
  const missing = extra.filter((r) => have.indexOf(r.label) === -1)
  if (missing.length) settings.rateLimits.rules = settings.rateLimits.rules.concat(missing)
  app.save(settings)

  // --- 4. auth config + templates -----------------------------------------
  roleField.values = values
  users.passwordAuth.enabled = cfg.password
  users.otp.enabled = cfg.otp
  users.otp.length = 6
  users.otp.duration = 600
  users.mfa.enabled = cfg.mfa !== "off"
  users.mfa.rule = cfg.mfa === "all" || cfg.mfa === "off" ? "" : roles.recordFilterAtLeast(cfg.mfa)
  // Each auth-refresh issues a new token of this lifetime; the browser signs
  // out after AUTH_IDLE_MINUTES of inactivity (frontend).
  users.authToken.duration = cfg.sessionHours * 3600

  const base = cfg.publicUrl
  const page = (blurb, href, label, after) =>
    "<p>Hello,</p>\n<p>" + blurb + "</p>\n" +
    (href ? "<p><a class=\"btn\" href=\"" + href + "\" target=\"_blank\" rel=\"noopener\">" + label + "</a></p>\n" : "") +
    (after || "") +
    "<p>If you didn't ask for this, you can ignore this email.</p>\n<p>Thanks,<br/>{APP_NAME}</p>"

  users.resetPasswordTemplate.subject = "Reset your {APP_NAME} password"
  users.resetPasswordTemplate.body = page("Click below to choose a new password.",
    base + "/#/auth/reset/{TOKEN}", "Reset password")
  users.verificationTemplate.body = page("Click below to verify your email address.",
    base + "/#/auth/confirm-verification/{TOKEN}", "Verify")
  users.otp.emailTemplate.subject = "Your {APP_NAME} sign-in code: {OTP}"
  users.otp.emailTemplate.body = page("Use the button to sign in, or enter this code: <strong>{OTP}</strong>",
    base + "/#/auth/otp/{OTP_ID}/{OTP}", "Sign in",
    "<p>The link and code expire in 10 minutes and work once.</p>\n")
  app.save(users)

  // Superusers: same token lifetime; the emailed second factor is opt-in
  // (SUPERUSER_MFA=on). Explicit off: a database that booted with it on
  // converges back without a manual dashboard edit.
  const supers = app.findCollectionByNameOrId("_superusers")
  supers.unmarshalJSON(supers.marshalJSON())
  supers.authToken.duration = cfg.sessionHours * 3600
  supers.otp.enabled = cfg.superuserMfa === "on"
  supers.mfa.enabled = cfg.superuserMfa === "on"
  supers.mfa.rule = ""
  app.save(supers)

  // --- 5. first admin, once -----------------------------------------------
  if (cfg.bootstrapEmail) {
    if (lib.getMeta(app, "bootstrap_admin")) {
      console.log("pocketbase-base: bootstrap admin already done; BOOTSTRAP_ADMIN_* is ignored and can be removed")
    } else {
      // An existing database (e.g. an app adopting the base) has no marker.
      // Promoting someone and overwriting their password must be deliberate.
      if (lib.findByEmail(app, cfg.bootstrapEmail) && !cfg.bootstrapRecovery) {
        throw new Error("pocketbase-base: refusing to start: BOOTSTRAP_ADMIN_EMAIL " + cfg.bootstrapEmail +
          " already has an account. Remove BOOTSTRAP_ADMIN_*, or set BOOTSTRAP_RECOVERY=1 to make it an admin" +
          " and reset its password (once; then remove all three)")
      }
      app.runInTransaction((tx) => {
        const coll = tx.findCollectionByNameOrId("users")
        let user = lib.findByEmail(tx, cfg.bootstrapEmail)
        const created = !user
        if (!user) {
          user = new Record(coll)
          user.set("email", cfg.bootstrapEmail)
        }
        user.set("role", "admin")
        user.set("suspended", false)
        user.set("suspended_reason", "")
        user.set("deleted_at", "")
        user.setPassword(cfg.bootstrapPassword)
        user.setVerified(true)
        tx.save(user)
        lib.setMeta(tx, "bootstrap_admin", { user_id: user.id, email: cfg.bootstrapEmail, at: new Date().toISOString() })
        lib.audit(tx, null, { id: user.id, email: cfg.bootstrapEmail }, "bootstrap_admin", created ? "created" : "promoted")
      })
      console.log("pocketbase-base: bootstrap admin ready: " + cfg.bootstrapEmail)
    }
  }

  console.log("pocketbase-base: " + cfg.appName + " at " + cfg.publicUrl +
    " | auth=" + cfg.authMethods.join(",") + " mfa=" + cfg.mfa +
    " superuserMfa=" + cfg.superuserMfa + " smtp=" + (smtpReady ? (smtpEnv ? "env" : "settings") : "off") + " rateLimits=" + cfg.rateLimits +
    " env=" + cfg.appEnv + " session=" + cfg.sessionHours + "h idle=" + cfg.idleMinutes + "m" +
    " superuserIPs=" + (cfg.superuserIPs.join(",") || "any"))
})
