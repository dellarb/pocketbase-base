// CORE TEST FIXTURE: the ladder the core tests run against, so they do not
// depend on (and an app's ladder cannot break) them.
module.exports = {
  appName: "Core Test",
  roles: [
    { value: "member", label: "Member" },
    { value: "staff", label: "Staff" },
    { value: "admin", label: "Admin" },
  ],
  defaultRole: "member",
}
