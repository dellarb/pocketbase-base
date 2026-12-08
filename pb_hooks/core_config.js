// CORE FILE (pocketbase-base). Do not edit in an app.
//
// Reads and validates the environment once per boot. Any problem is collected
// and reported together; core_boot.pb.js refuses to start the server if there
// is one, so a misconfigured deploy fails loudly instead of half-working.
//
//   PB_PUBLIC_URL            required, http(s) origin the browser uses
//   PB_ENCRYPTION_KEY        32 chars (recommended); encrypts stored settings
//   APP_NAME                 optional, overrides app_config.appName
//   AUTH_METHODS             password,otp (default "password"); "otp" = magic link + code
//   AUTH_MFA                 off | all | <role>  (default off); needs password AND otp
//   SMTP_HOST/PORT/USERNAME/PASSWORD/TLS     optional; configures PocketBase SMTP
//   SMTP_SENDER_ADDRESS/SENDER_NAME          sender for every mail
//   SMTP_REQUIRED            1 (default) | 0 — 0 allows booting without SMTP (dev/tests)
//   RATE_LIMITS              on (default) | off
//   BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD   first app admin, once only

const roles = require(`${__hooks}/core_roles.js`)

function env(name, fallback) {
  const v = $os.getenv(name)
  return v === undefined || v === null || v === "" ? fallback : String(v).trim()
}

function read() {
  const errors = []
  const cfg = {}

  try {
    cfg.roles = roles.ladder()
  } catch (err) {
    errors.push(String(err.message || err))
    cfg.roles = []
  }

  cfg.publicUrl = env("PB_PUBLIC_URL", "").replace(/\/$/, "")
  if (!/^https?:\/\/[^\s/]+$/.test(cfg.publicUrl)) {
    errors.push("PB_PUBLIC_URL must be an origin like https://app.example.com (got " + JSON.stringify(cfg.publicUrl) + ")")
  }

  const key = env("PB_ENCRYPTION_KEY", "")
  if (key && key.length !== 32) errors.push("PB_ENCRYPTION_KEY must be exactly 32 characters")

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
  if (cfg.smtp.host && !/^[^\s@]+@[^\s@]+$/.test(cfg.senderAddress)) {
    errors.push("SMTP_SENDER_ADDRESS is required when SMTP_HOST is set")
  }
  cfg.smtpRequired = env("SMTP_REQUIRED", "1") !== "0"

  cfg.rateLimits = env("RATE_LIMITS", "on")
  if (cfg.rateLimits !== "on" && cfg.rateLimits !== "off") errors.push("RATE_LIMITS must be on or off")

  cfg.bootstrapEmail = env("BOOTSTRAP_ADMIN_EMAIL", "").toLowerCase()
  cfg.bootstrapPassword = env("BOOTSTRAP_ADMIN_PASSWORD", "")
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
  }
}

module.exports = { read, publicView }
