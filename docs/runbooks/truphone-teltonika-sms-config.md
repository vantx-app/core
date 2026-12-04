# Truphone / 1GLOBAL IoT API — Remote Teltonika SMS Configuration Runbook

Use this runbook to inspect SIM status, query Teltonika parameters (`getparam`, `getver`), and push remote configuration updates (`setparam`, `cpureset`) over SMS via the **Truphone / 1GLOBAL IoT Portal API** (`https://iot.truphone.com/api/v2.0/`).

> **Security:** Never commit the Truphone API token or Teltonika SMS password to git. Keep them in gitignored `.env.local` (`TRUPHONE_API_TOKEN`, `TELTONIKA_SMS_LOGIN`, `TELTONIKA_SMS_PASSWORD`).

---

## 1. Load Credentials

```bash
set -a && source .env.local && set +a
```

Required variables in `.env.local`:
```bash
TRUPHONE_API_TOKEN=...
TELTONIKA_SMS_LOGIN=...
TELTONIKA_SMS_PASSWORD=...
```

---

## 2. Verified Truphone / 1GLOBAL API v2.0 Endpoints

All requests require `Authorization: Token $TRUPHONE_API_TOKEN`.

### Inspect SIM metadata (IMEI, MSISDN, service pack, bearer services)
```bash
curl -sS --location "https://iot.truphone.com/api/v2.0/sims/${ICCID}" \
  --header "Authorization: Token ${TRUPHONE_API_TOKEN}"
```
*(Note: Truphone returns the 14-digit IMEI without the final Luhn check digit, e.g. `86512407092121` for `865124070921210`.)*

### Check SIM active status & recent data CDRs
```bash
curl -sS --location "https://iot.truphone.com/api/v2.0/sims/${ICCID}/status" \
  --header "Authorization: Token ${TRUPHONE_API_TOKEN}"

curl -sS --location "https://iot.truphone.com/api/v2.0/sims/${ICCID}/cdrs" \
  --header "Authorization: Token ${TRUPHONE_API_TOKEN}"
```

### Send SMS command to a device
```bash
curl -sS --location "https://iot.truphone.com/api/v2.0/sims/send_sms" \
  --header "Authorization: Token ${TRUPHONE_API_TOKEN}" \
  --header "Content-Type: application/json" \
  --data "{
    \"iccid\": [\"${ICCID}\"],
    \"text\": \"${TELTONIKA_SMS_LOGIN} ${TELTONIKA_SMS_PASSWORD} getparam 900;902;903;910;107\"
  }"
```
Returns `{"resourceURL":"https://iot.truphone.com/api/v2.0/sims/send_sms/status/<id>/","detail":"OK"}`.

### Read SMS delivery status & device replies (MT + MO history)
```bash
# Latest outbound commands AND inbound device replies (newest first)
curl -sS --location "https://iot.truphone.com/api/v2.0/sims/send_sms/status/" \
  --header "Authorization: Token ${TRUPHONE_API_TOKEN}"

# Specific message delivery status
curl -sS --location "https://iot.truphone.com/api/v2.0/sims/send_sms/status/<id>/" \
  --header "Authorization: Token ${TRUPHONE_API_TOKEN}"
```

---

## 3. Teltonika SMS Command Cheatsheet (FMC650)

Format when SMS login/password is configured:
```text
<login> <password> <command>
```
*(When no login/password is set on a unit, Teltonika requires two leading spaces: `  <command>`.)*

| Goal | Command |
|---|---|
| Read one or more parameters (semicolon-separated, max 160 chars) | `getparam 900;902;903;910;107` |
| Update one or more parameters | `setparam 900:3;910:0` |
| Check firmware & hardware version | `getver` |
| Reboot device | `cpureset` |

### FMC650 Time Synchronization & Record Saving Parameters

| Param ID | Type | Default | Range / Values | Unit / Meaning |
|---:|---|---|---|---|
| **`900`** | Uint8 | `1` | `0` = GPS only, `1` = NITZ and NTP, `2` = NTP, `3` = NITZ | Synchronization settings |
| **`910`** | Uint8 | `0` | `0` – `300` | NTP Resync (**seconds**) |
| **`902`** | S8[55] | `avl1.teltonika.lt` | 0–55 char string | NTP server 1 |
| **`903`** | S8[55] | `pool.ntp.org` | 0–55 char string | NTP server 2 |
| **`107`** | Uint8 | `2` | `0` = After Position Fix, `1` = Always, `2` = After Time Sync | Records saving/sending without TS |

> **Known FMC650 Issue (`2036-02-07 06:28:16 UTC`):** When `900` includes NTP (`1` or `2`) and an NTP query fails or returns `0` in weak rural cellular coverage with `satellites = 0`, FMC650 performs unsigned 32-bit NTP→Unix subtraction (`0u - 2208988800u = 2085978496`), setting the clock to `2036-02-07 06:28:16 UTC`. Setting `900:3;910:0` (*NITZ only*, NTP resync disabled) avoids this bug while preserving hourly heartbeats even without a GPS fix. The ingestor also ignores future-skewed timestamps (`> receivedAt + MAX_FUTURE_TIMESTAMP_SKEW_MS`) when updating `device_live_states`.

---

## 4. Known Field SIMs

| Label | Model | IMEI | Truphone ICCID | Firmware (verified) | Notes |
|---|---|---|---|---|---|
| **Come Coco** (John Deere 310J) | `FMC650` (`FMC650_FMS`) | `865124070921210` | `8944474400007701493` | `03.01.01.Rev.15` | Configured `900:3;910:0` on 2026-12-03 (NITZ only) |
