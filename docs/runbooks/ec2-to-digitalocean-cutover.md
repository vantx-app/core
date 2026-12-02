# Runbook: Zero-Loss Telemetry Cutover (AWS EC2 → DigitalOcean)

> **Confirmed Live Endpoint:** `ingestor.vantx.app:9000`  
> Because your active Teltonika units (sedans + John Deere 310J) already point to `ingestor.vantx.app:9000`, **zero device reprogramming via FOTA or SMS is required**. Switching servers is a single DNS `A` record change.

---

## Step 1 — Back Up Existing EC2 Telemetry Data

SSH into the current AWS EC2 instance and grab a fresh custom-format `pg_dump` (in addition to `vantx_backup`'s daily dumps):

```bash
# On AWS EC2
docker exec vantx_db pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc > ~/vantx_ec2_pre_cutover.dump
ls -lh ~/vantx_ec2_pre_cutover.dump
```

Copy the dump safely to your local machine (and optionally DigitalOcean Spaces for archival):

```bash
# On your local machine
scp -i <ec2-key.pem> ubuntu@<EC2_IP>:~/vantx_ec2_pre_cutover.dump ./vantx_ec2_pre_cutover.dump
```

---

## Step 2 — Provision Predictable DigitalOcean Droplet ($6/mo)

1. Create a DigitalOcean Droplet:
   - **Region:** `NYC3` or `ATL1` (lowest latency to Panama, ~45–60 ms)
   - **Plan:** Basic Regular **$6/mo** (1 vCPU, 1 GB RAM, 25 GB SSD — 1-click resize to $12/mo 2 GB RAM when Milestone 2 launches)
   - **OS:** Ubuntu 24.04 LTS
   - **IPv6:** Optional (free), but keep `ingestor.vantx.app` as an **IPv4 `A` record only** (do not add an `AAAA` record for Teltonika TCP).
2. Add a **2 GB swap file** (safety cushion for 1 GB RAM Droplet):

```bash
# On DigitalOcean Droplet
fallocate -l 2G /swapfile
chmod 600 /swapfile
mkswap /swapfile
swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

3. Configure UFW firewall (SSH, HTTP/HTTPS for Nginx, and Teltonika TCP port `9000`; health port `9001` stays localhost-only):

```bash
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 9000/tcp
ufw enable
ufw status
```

4. Install Docker, Docker Compose plugin, and Nginx + Certbot:

```bash
curl -fsSL https://get.docker.com | sh
apt-get update && apt-get install -y nginx certbot python3-certbot-nginx apache2-utils jq
```

5. Schedule the 0-RAM-overhead nightly database backup via host cron:

```bash
chmod +x /opt/vantx-core/infra/digitalocean/backup.sh
(crontab -l 2>/dev/null; echo "0 3 * * * /opt/vantx-core/infra/digitalocean/backup.sh >> /var/log/vantx-backup.log 2>&1") | crontab -
```

---

## Step 3 — Deploy the Lean v2 Telemetry Stack

Clone this repository onto the Droplet (or copy `infra/digitalocean/`), configure `.env`, and bring up the 4 containers:

```bash
cd /opt/vantx-core/infra/digitalocean
cp .env.example .env
# Edit .env with a strong DB_PASSWORD (keep IMEI_ALLOWLIST_MODE=auto_register and VALIDATION_MODE=warn)
nano .env

docker compose up -d --build
docker compose ps
```

Verify health on localhost:

```bash
curl -s http://127.0.0.1:9001/health | jq .
```

Run the v2 Prisma + TimescaleDB migration:

```bash
cd /opt/vantx-core
DATABASE_URL="postgresql://postgres:<DB_PASSWORD>@127.0.0.1:5432/vantx?schema=public" \
  npm run db:migrate:deploy
```

Confirm `raw_telemetry_records` is a TimescaleDB hypertable:

```bash
docker exec vantx_db psql -U postgres -d vantx -c \
  "SELECT hypertable_name, compression_enabled FROM timescaledb_information.hypertables;"
```

---

## Step 4 — Import Historical EC2 Data (Sedans + John Deere 310J + Panama `MapLink`s)

Copy `vantx_ec2_pre_cutover.dump` onto the DigitalOcean Droplet and restore it into a temporary `legacy_v1` schema (isolated from `public`):

```bash
# Upload from local machine
scp ./vantx_ec2_pre_cutover.dump root@<DO_DROPLET_IP>:/tmp/vantx_ec2_pre_cutover.dump

# On DigitalOcean Droplet: restore into isolated legacy_v1 schema
docker cp /tmp/vantx_ec2_pre_cutover.dump vantx_db:/tmp/ec2.dump
docker exec vantx_db psql -U postgres -d vantx -c "CREATE SCHEMA IF NOT EXISTS legacy_v1;"
docker exec vantx_db pg_restore -U postgres -d vantx --no-owner --no-acl /tmp/ec2.dump \
  || true
```

> **Note:** If the EC2 dump explicitly targets `public` schema, restore it into a temporary side DB `vantx_legacy_tmp` instead, rename its `public` schema to `legacy_v1`, or export tables into `legacy_v1`. Example cleanest approach:
> ```bash
> docker exec vantx_db createdb -U postgres vantx_legacy_tmp
> docker exec vantx_db pg_restore -U postgres -d vantx_legacy_tmp --no-owner --no-acl /tmp/ec2.dump
> docker exec vantx_db psql -U postgres -d vantx_legacy_tmp -c 'ALTER SCHEMA public RENAME TO legacy_v1;'
> docker exec vantx_db pg_dump -U postgres -d vantx_legacy_tmp -n legacy_v1 | docker exec -i vantx_db psql -U postgres -d vantx
> docker exec vantx_db dropdb -U postgres vantx_legacy_tmp
> ```

Now run the idempotent importer:

```bash
cd /opt/vantx-core
DATABASE_URL="postgresql://postgres:<DB_PASSWORD>@127.0.0.1:5432/vantx?schema=public" \
  npm --workspace=@vantx/database run import:v1
```

This imports:
- `Device` + `Vehicle` → `public.hardware_devices` (`status = ACTIVE`)
- `TelemetryLog` (with `rawIoData`) → `public.raw_telemetry_records` (`source = 'V1_IMPORT'`)
- `TelemetryLog` (older rows without `rawIoData`) → `public.legacy_v1_telemetry`
- `MapLink` (curated Panama speed limits) → `public.map_links`

---

## Step 5 — Zero-Touch DNS Cutover (`ingestor.vantx.app`)

1. Lower DNS TTL for `ingestor.vantx.app` to `60` seconds (if not already low).
2. Update the DNS **`A` record** for **`ingestor.vantx.app`** from `<EC2_IP>` → `<DO_DROPLET_IP>`.
3. Monitor live incoming devices and readiness flags on DigitalOcean:

```bash
# Watch live devices & install readiness (GPS fix, voltage, ignition, VIN)
curl -s http://127.0.0.1:9001/commissioning/recent | jq .

# Watch ingestion counters & verify crcWarnings === 0
curl -s http://127.0.0.1:9001/metrics | jq .
```

---

## Step 6 — 24–48h Verification, Delta Sync & EC2 Shutdown

1. After 24–48 hours of live operation on DigitalOcean:
   - Confirm all sedans and the **John Deere 310J** show recent `lastSeenAt` in `/commissioning/recent`.
   - Confirm `crcWarnings === 0` and `quarantinedPackets === 0` in `/metrics`.
   - Flip `VALIDATION_MODE=enforce` in `infra/digitalocean/.env` and restart: `docker compose up -d vantx_ingestor`.
2. Capture one final delta `pg_dump` from EC2 (for any packets that arrived during the 60s DNS cutover window), re-run `import:v1` (safe & idempotent), and drop `legacy_v1` once verified:
   ```bash
   docker exec vantx_db psql -U postgres -d vantx -c "DROP SCHEMA legacy_v1 CASCADE;"
   ```
3. Confirm zero active TCP connections remain on EC2 port 9000 (`ss -tnp | grep :9000`), then **stop and terminate the EC2 instance** to end unpredictable AWS billing.
