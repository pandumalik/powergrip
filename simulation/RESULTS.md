# Keycloak sync simulation

**60 of 61 checks passed.** Run on 2026-12-31 19:21 UTC in 83 s.

Real Keycloak 26.1, OpenLDAP and Postgres 17 in throwaway containers, with the real PowerGrip backend. All people are made up.
Active Directory itself was not available: its account-disabled flag was imitated by disabling the user in Keycloak.

Run it again: `cd backend && cargo build && cd .. && node simulation/run.mjs`

## A. LDAP behind Keycloak, manager field filled in

OpenLDAP holds 7 people whose `manager` is an LDAP DN, as in Active Directory. Keycloak reads LDAP; PowerGrip reads only Keycloak.

| Result | Check |
|---|---|
| Pass | All 7 people are imported |
| Pass | The whole tree matches LDAP |
| Pass | Hierarchy path is computed (sari > budi > dewi > agus) |
| Pass | Job title, department and employee number come along |
| Pass | Only the CEO is listed without a manager, and nothing needs attention |
| Pass | An LDAP user signs in with their LDAP password |
| Pass | A second sync changes nothing |
| Pass | A manager that comes from LDAP cannot be edited in PowerGrip |
| Pass | Boss and report can swap places in LDAP without a false loop |
| Pass | A disabled account is offboarded and its access is revoked |
| Pass | Offboarded people are listed only in the archive |
| Pass | A session that was already open stops working |
| Pass | A deleted account is reported but not offboarded |
| Pass | Someone still enabled in Keycloak cannot be deleted |
| Pass | People with access history can be deleted and disappear from the app |
| Pass | The archive keeps the person, the closed access, the project role and who deleted them |
| Pass | Audit entries still lead to the deleted person |
| Pass | Only the deleted person leaves the project team |
| Pass | The next sync does not bring deleted people back |
| Pass | With Keycloak switched off the sync reports it and changes nobody |

First sync

```json
{
  "created": 7,
  "error": null,
  "issues": [],
  "noManager": [
    "sari (sari@company.test)"
  ],
  "offboarded": 0,
  "unchanged": 0,
  "updated": 0
}
```

Reporting lines in PowerGrip

```text
sari
  budi
    admin
    dewi
      agus
  rina
    tono
```

After the reorganisation in LDAP

```text
sari
  dewi
    agus
    budi
      admin
  rina
    tono
```

Sync after Agus was disabled and Tono was deleted from LDAP

```json
{
  "created": 0,
  "error": null,
  "issues": [
    "tono@company.test: no longer in Keycloak. Offboard them here if they left."
  ],
  "noManager": [
    "sari (sari@company.test)"
  ],
  "offboarded": 1,
  "unchanged": 5,
  "updated": 0
}
```

## B. Keycloak only, manager field empty

No LDAP. First nobody has a manager, then the field is filled with the kinds of bad data found in real directories.

| Result | Check |
|---|---|
| Pass | The sync succeeds and imports everyone with an email |
| Pass | Everyone is listed under "No manager" |
| Pass | An account without email is skipped and reported |
| Pass | Sign-in works without a manager |
| Pass | An Admin can set the manager by hand and the next sync keeps it |
| Pass | Someone already in PowerGrip is linked by email; job title and manager set there are kept |
| Pass | An unknown manager is reported and the previous one is kept |
| Pass | Being your own manager counts as having none |
| Pass | A manager can also be given as an email address, in any case |
| Pass | A circle in Keycloak is reported and does not break the tree |
| Pass | A changed email updates the same person instead of adding a second one |
| Pass | Losing the role in Keycloak removes it in PowerGrip at the next sign-in |
| Pass | With two-step verification the password form is refused and points to single sign-on |
| Pass | Single sign-on asks for the 6-digit code, then signs in |
| Pass | The same sign-in answer cannot be used twice |
| Pass | A stolen code is useless without the secret kept in the browser tab |

First sync, nobody has a manager

```json
{
  "created": 6,
  "error": null,
  "issues": [
    "printer-bot: not imported, no usable email address."
  ],
  "noManager": [
    "admin (admin@company.test)",
    "joko (joko@company.test)",
    "lead (lead@company.test)",
    "mfa (mfa@company.test)",
    "nina (nina@company.test)",
    "single (single@company.test)"
  ],
  "offboarded": 0,
  "unchanged": 0,
  "updated": 0
}
```

Unknown manager, own manager, manager given as email

```json
{
  "created": 0,
  "error": null,
  "issues": [
    "nina (nina@company.test): manager \"CN=Someone Gone,OU=IT,DC=company,DC=test\" was not found among the imported people.",
    "printer-bot: not imported, no usable email address."
  ],
  "noManager": [
    "admin (admin@company.test)",
    "lead (lead@company.test)",
    "mfa (mfa@company.test)",
    "single (single@company.test)"
  ],
  "offboarded": 0,
  "unchanged": 6,
  "updated": 1
}
```

Lia and Joko are each other's manager in Keycloak

```json
{
  "created": 0,
  "error": null,
  "issues": [
    "joko (joko@company.test): manager ignored, the reporting line in Keycloak goes in a circle.",
    "lead (lead@company.test): manager ignored, the reporting line in Keycloak goes in a circle.",
    "nina (nina@company.test): manager \"CN=Someone Gone,OU=IT,DC=company,DC=test\" was not found among the imported people.",
    "printer-bot: not imported, no usable email address."
  ],
  "noManager": [
    "admin (admin@company.test)",
    "lead (lead@company.test)",
    "mfa (mfa@company.test)",
    "single (single@company.test)"
  ],
  "offboarded": 0,
  "unchanged": 6,
  "updated": 1
}
```

Reporting lines at the end

```text
admin
lead
  joko
  nina
  veteran
mfa
single
```

## C. Large directory and failures

450 people (three pages of results), then the sync client loses its permission.

| Result | Check |
|---|---|
| Pass | All 450 people are imported |
| Pass | Every reporting line is right |
| Pass | X created |
| Pass | X client with only an asset refused, then deletable |
| Pass | X edit is in history, secret is not |
| Pass | X bad email 400 |
| Pass | X blank name 400 |
| Pass | X contracts |
| Pass | X request and approve |
| Pass | X permanent has no end |
| Pass | X permanent with end 400 |
| Pass | X temporary has an end |
| Pass | X notes cleared |
| Pass | X metadata merged |
| Pass | X revoke |
| Pass | X grant deletion audited |
| Pass | X metadata edit keeps role |
| Pass | X timesheet saved |
| Pass | X timesheet filters |
| Pass | X summary |
| Pass | X blank timesheet 400 |
| Pass | X removed row delete |
| Pass | X removed endpoints |
| **FAIL** | X cleanup<br>got `[false,true,false]`, expected `[true,true,true]` |
| Pass | Without the view-users role the sync fails with a clear message |

Re-syncing 450 people took 1.7 s.
