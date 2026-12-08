// CORE FILE (pocketbase-base). Do not edit in an app.
//
// Reads and validates the environment once per boot. Any problem is collected
// and reported together; core_boot.pb.js refuses to start the server if there
// is one, so a misconfigured deploy fails loudly instead of half-working.
//
//   APP_ENV                  required: production | development
//   PB_PUBLIC_URL            required, http(s) origin the browser uses (https in production)
//   PB_ENCRYPTION_KEY        32 chars; encrypts stored settings (required in production)
//   APP_NAME                 optional, overrides app_config.appName
//   AUTH_METHODS             password,otp (default "password"); "otp" = magic link + code
//   AUTH_MFA                 off | all | <role>  (default off); needs password AND otp
//   AUTH_SESSION_HOURS       token lifetime, 1-720 (default 8); each refresh starts a new one
//   AUTH_IDLE_MINUTES        browser signs out after this much inactivity, 0 = never (default 30)
//   SMTP_HOST/PORT/USERNAME/PASSWORD/TLS     optional; OVERRIDES the SMTP settings saved in
//                            /_/. Configure mail in the dashboard; use these as a fallback
//                            for a fresh database or a broken dashboard
//   SMTP_SENDER_ADDRESS/SENDER_NAME          sender for every mail (same: overrides /_/)
//   SMTP_REQUIRED            1 (default) | 0 — 0 allows booting without SMTP (dev/tests,
//                            password-only); refused in production or with otp
//   RATE_LIMITS              on (default) | off (refused in production)
//   SUPERUSER_IPS            IPs/CIDRs allowed to use superuser APIs (required in production)
//   SUPERUSER_MFA            off (default) | on — emailed code as a second superuser factor.
//                            Must be set explicitly in production (no implicit default)
//   TRUSTED_PROXY_HEADERS    e.g. X-Forwarded-For: client-IP header set by your proxy
//   BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD   first app admin, once only
//   BOOTSTRAP_RECOVERY       1 lets the bootstrap take over an existing account
//   DEV_SUPERUSER_SYNC       read only to refuse it in production (see docker/entrypoint.sh)

const roles = require(`${__hooks}/core_roles.js`)

function env(name, fallback) {
  const v = $os.getenv(name)
  return v === undefined || v === null || v === "" ? fallback : String(v).trim()
}

function list(name) {
  return env(name, "").split(",").map((s) => s.trim()).filter(Boolean)
}

function intIn(errors, name, fallback, min, max) {
  const raw = env(name, String(fallback))
  const n = /^\d+$/.test(raw) ? parseInt(raw, 10) : NaN
  if (!(n >= min && n <= max)) errors.push(name + " must be a whole number from " + min + " to " + max + " (got " + JSON.stringify(raw) + ")")
  return n
}

const IP = /^(\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?|[0-9a-fA-F:]*:[0-9a-fA-F:.]*(\/\d{1,3})?)$/

function read() {
  const errors = []
  const cfg = {}

  try {
    cfg.roles = roles.ladder()
  } catch (err) {
    errors.push(String(err.message || err))
    cfg.roles = []
  }

  cfg.appEnv = env("APP_ENV", "")
  if (cfg.appEnv !== "production" && cfg.appEnv !== "development") {
    errors.push("APP_ENV must be production or development (got " + JSON.stringify(cfg.appEnv) + ")")
  }
  const prod = cfg.appEnv === "production"
  cfg.production = prod

  cfg.publicUrl = env("PB_PUBLIC_URL", "").replace(/\/$/, "")
  if (!/^https?:\/\/[^\s/]+$/.test(cfg.publicUrl)) {
    errors.push("PB_PUBLIC_URL must be an origin like https://app.example.com (got " + JSON.stringify(cfg.publicUrl) + ")")
  } else if (prod && !/^https:/.test(cfg.publicUrl)) {
    errors.push("PB_PUBLIC_URL must be https in production")
  }

  const key = env("PB_ENCRYPTION_KEY", "")
  cfg.encrypted = !!key
  if (key && key.length !== 32) errors.push("PB_ENCRYPTION_KEY must be exactly 32 characters")
  if (prod && !key) errors.push("PB_ENCRYPTION_KEY is required in production")

  cfg.appName = env("APP_NAME", roles.appName() || "App")

  cfg.authMethods = env("AUTH_METHODS", "password").split(",").map((s) => s.trim()).filter(Boolean)
  for (const m of cfg.authMethods) {
    if (m !== "password" && m !== "otp") errors.push("AUTH_METHODS: unknown method " + JSON.stringify(m) + " (use password, otp)")
  }
  if (cfg.authMethods.length === 0) errors.push("AUTH_METHODS must list at least one method")
  cfg.password = cfg.authMethods.indexOf("password") !== -1
  cfg.otp = cfg.authMethods.indexOf("otp") !== -1

  cfg.mfa = env("AUTH_MFA", "off")
  if (cfg.mfa !== "off" && cfg.mfa !== "all" && cfg.roles.length && !roles.isKnown(cfg.mfa)) {
    errors.push("AUTH_MFA must be off, all, or a role from app_config (got " + JSON.stringify(cfg.mfa) + ")")
  }
  if (cfg.mfa !== "off" && !(cfg.password && cfg.otp)) {
    errors.push("AUTH_MFA needs both factors: set AUTH_METHODS=password,otp")
  }

  cfg.sessionHours = intIn(errors, "AUTH_SESSION_HOURS", 8, 1, 720)
  cfg.idleMinutes = intIn(errors, "AUTH_IDLE_MINUTES", 30, 0, 1440)

  cfg.smtp = {
    host: env("SMTP_HOST", ""),
    port: parseInt(env("SMTP_PORT", "587"), 10),
    username: env("SMTP_USERNAME", ""),
    password: env("SMTP_PASSWORD", ""),
    tls: env("SMTP_TLS", "false") === "true",
  }
  if (cfg.smtp.host && !(cfg.smtp.port > 0)) errors.push("SMTP_PORT must be a number")
  cfg.senderAddress = env("SMTP_SENDER_ADDRESS", "")
  cfg.senderName = env("SMTP_SENDER_NAME", cfg.appName)
  // Only write sender fields from env when env actually set them, so a UI edit
  // in /_/ is not reverted on every restart.
  cfg.senderAddressFromEnv = !!cfg.senderAddress
  cfg.senderNameFromEnv = !!env("SMTP_SENDER_NAME", "")
  if (cfg.smtp.host && !/^[^\s@]+@[^\s@]+$/.test(cfg.senderAddress)) {
    errors.push("SMTP_SENDER_ADDRESS is required when SMTP_HOST is set")
  }
  cfg.smtpRequired = env("SMTP_REQUIRED", "1") !== "0"
  if (!cfg.smtpRequired && prod) errors.push("SMTP_REQUIRED=0 is not allowed in production")
  if (!cfg.smtpRequired && cfg.otp) errors.push("SMTP_REQUIRED=0 cannot be used with AUTH_METHODS=otp: codes could not be delivered")

  cfg.superuserMfa = env("SUPERUSER_MFA", "off")
  if (cfg.superuserMfa !== "off" && cfg.superuserMfa !== "on") {
    errors.push("SUPERUSER_MFA must be off or on (got " + JSON.stringify(cfg.superuserMfa) + ")")
  }
  // No implicit default in production: the operator must say which one they
  // want. `off` is a deliberate choice (IP allowlist + proxy only), not a
  // fallthrough, and `on` must not be silently dropped by a typo elsewhere.
  if (prod && !env("SUPERUSER_MFA", "")) {
    errors.push("SUPERUSER_MFA must be set in production: off (IP allowlist only) or on (emailed code too)")
  }
  if (cfg.superuserMfa === "on" && !(cfg.password && cfg.otp)) {
    errors.push("SUPERUSER_MFA=on needs both factors: set AUTH_METHODS=password,otp")
  }
  // Whether mail can actually be sent (env or stored /_/) is checked in
  // core_boot, where the saved settings are readable.

  cfg.rateLimits = env("RATE_LIMITS", "on")
  if (cfg.rateLimits !== "on" && cfg.rateLimits !== "off") errors.push("RATE_LIMITS must be on or off")
  if (prod && cfg.rateLimits === "off") errors.push("RATE_LIMITS=off is not allowed in production")

  cfg.superuserIPs = list("SUPERUSER_IPS")
  for (const ip of cfg.superuserIPs) {
    if (!IP.test(ip)) errors.push("SUPERUSER_IPS: not an IP or CIDR: " + JSON.stringify(ip))
  }
  if (prod && cfg.superuserIPs.length === 0) {
    errors.push("SUPERUSER_IPS is required in production (the IPs/CIDRs allowed to use the superuser API and /_/)")
  }

  cfg.proxyHeaders = list("TRUSTED_PROXY_HEADERS")
  for (const h of cfg.proxyHeaders) {
    if (!/^[A-Za-z0-9-]+$/.test(h)) errors.push("TRUSTED_PROXY_HEADERS: not a header name: " + JSON.stringify(h))
  }

  if (prod && env("DEV_SUPERUSER_SYNC", "0") === "1") errors.push("DEV_SUPERUSER_SYNC=1 is not allowed in production")

  cfg.bootstrapEmail = env("BOOTSTRAP_ADMIN_EMAIL", "").toLowerCase()
  cfg.bootstrapPassword = env("BOOTSTRAP_ADMIN_PASSWORD", "")
  cfg.bootstrapRecovery = env("BOOTSTRAP_RECOVERY", "0") === "1"
  if (!!cfg.bootstrapEmail !== !!cfg.bootstrapPassword) {
    errors.push("BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD must be set together")
  }
  if (cfg.bootstrapPassword && cfg.bootstrapPassword.length < 10) {
    errors.push("BOOTSTRAP_ADMIN_PASSWORD must be at least 10 characters")
  }

  cfg.errors = errors
  return cfg
}

/** Public subset for /api/app/config. Never include secrets. */
function publicView(cfg) {
  return {
    appName: cfg.appName,
    authMethods: cfg.authMethods,
    roles: cfg.roles,
    idleMinutes: cfg.idleMinutes,
  }
}

module.exports = { read, publicView }
