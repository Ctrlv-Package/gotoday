# Backup to Backblaze B2

A daily backup of the GoToday database **and** the photos, to Backblaze B2.

## What is backed up

One `pg_dump` custom-format file per day (`gotoday-YYYY-MM-DD.dump`). That
single dump covers **both** the database and the photos: every stored photo
lives in the database (the `images` table, `data` bytea, served as
`/img/<key>`) — there are no photo files on disk to tar. The only photo
file outside the database is `public/seed-photos/` in the repo itself,
which git already backs up.

The backup keeps the last **7 daily** backups; older ones are pruned
automatically. A monthly restore check proves the backups can actually be
restored (a backup you cannot restore is useless).

Cost: B2 gives the first 10 GB free. A compressed dump is well under that,
so the backup should cost $0. (B2 storage is $6.95/TB/month after the free
10 GB.)

## Configuration (environment variables)

No credentials are in the repo. Everything comes from the environment —
on the box, from `/opt/gotoday/.env.local` (the same file the app reads).

| Variable | Required | What it is |
| --- | --- | --- |
| `DATABASE_URL` | yes | The Postgres connection string (already in the env file — the app uses it). |
| `PGSSLMODE` / `DATABASE_SSL_MODE` | no (default `require`) | The box Postgres uses a self-signed certificate, so the connection is encrypted but not verified — same as the app. |
| `B2_BUCKET` | yes | The B2 bucket name, e.g. `gotoday-backups`. |
| `B2_KEY_ID` | yes | The B2 application key ID. |
| `B2_APPLICATION_KEY` | yes | The B2 application key (the secret). |
| `B2_ENDPOINT` | yes | The bucket's S3 endpoint, e.g. `https://s3.us-west-000.backblazeb2.com` (copy it from the bucket page). |
| `B2_REGION` | no (default `us-west-000`) | The region in the endpoint URL (the part after `s3.`). Set it if your bucket is in a different region. |
| `BACKUP_KEEP_DAYS` | no (default `7`) | How many daily backups to keep. |
| `BACKUP_PREFIX` | no (default `gotoday`) | The folder inside the bucket. |
| `GOTODAY_ENV_FILE` | no (default `/opt/gotoday/.env.local`) | Where the scripts read the variables from. |

## Step 1 — Create the B2 bucket and application key

Do this on the Backblaze website (backblaze.com), signed in.

1. Go to **B2 Cloud Storage → Buckets → Create a Bucket**.
2. Bucket name: `gotoday-backups`. Files in Bucket: **Private**. Create it.
3. Open the bucket you just made and copy the **S3 Endpoint** (it looks like `https://s3.us-west-000.backblazeb2.com`). You need it for `B2_ENDPOINT`. The region is the part after `s3.` (here `us-west-000`) — that is `B2_REGION`.
4. Go to **B2 Cloud Storage → App Keys → Add a New Application Key**.
5. Name: `gotoday-backup`. Allow access to: **only this bucket** (`gotoday-backups`). Allow: **Read, Write and Delete** (the backup uploads and prunes old backups; the restore check downloads).
6. Create it and **copy the keyID and the applicationKey right away** — the applicationKey is shown once. Those are `B2_KEY_ID` and `B2_APPLICATION_KEY`.

## Step 2 — Install rclone and confirm pg_dump on the box

Run these on the Hetzner box, one at a time, from the repo directory.

```
cd /opt/gotoday
```

```
curl https://rclone.org/install.sh | sudo bash
```

Do **not** install rclone from apt (`sudo apt install -y rclone`):
Ubuntu 24.04's packaged rclone (v1.66) is too old — it does not know the
`Backblaze` S3 provider mode the backup scripts use, and uploads fail with
B2's "Location constraint specifies another region" error. The official
installer above puts in a current rclone that knows that provider.

```
rclone version
```

```
which pg_dump pg_restore psql
```

All three (`pg_dump`, `pg_restore`, `psql`) should print a path — they
come with the PostgreSQL 16 already on the box. If any is missing, install
the client tools (`sudo apt install -y postgresql-client-16`).

## Step 3 — Put the credentials in the box env file

Add these lines to `/opt/gotoday/.env.local` (the same file that already
holds `DATABASE_URL`). Replace the placeholders with the real values from
Step 1. Do not paste the real values into chat.

```
B2_BUCKET=gotoday-backups
B2_KEY_ID=PASTE_THE_KEY_ID_HERE
B2_APPLICATION_KEY=PASTE_THE_APPLICATION_KEY_HERE
B2_ENDPOINT=https://s3.us-west-000.backblazeb2.com
B2_REGION=us-west-000
```

## Step 4 — Run a manual backup

First make sure the box has the latest code (the scripts live in the repo):

```
cd /opt/gotoday && git pull
```

Then run the backup (run it with `bash` so no executable bit is needed):

```
bash scripts/backup-to-b2.sh
```

Success looks like this (times and sizes will differ):

```
[...] GoToday backup starting (database: gotoday, bucket: gotoday-backups, keep: 7 days)
[...] Dumping the database to gotoday-2026-12-27.dump ...
[...] Dump written: gotoday-2026-12-27.dump (412M)
[...] Dump verified: it contains the images table (photos) and the events table.
[...] Uploading to B2: b2:gotoday-backups/gotoday/gotoday-2026-12-27.dump ...
[...] Upload complete: b2:gotoday-backups/gotoday/gotoday-2026-12-27.dump (... bytes)
[...] Pruning backups older than 7 days ...
[...] GoToday backup finished OK
```

If it fails, it exits non-zero with a clear `ERROR:` line — see
Troubleshooting below.

## Step 5 — Daily cron

Run the backup every day at 03:00 server time. Add this line with `crontab -e`:

```
0 3 * * * bash /opt/gotoday/scripts/backup-to-b2.sh >> /opt/gotoday/backup.log 2>&1
```

The script reads its config from `/opt/gotoday/.env.local` itself, so the
cron line needs no environment variables. Check the log after the first
night: `tail /opt/gotoday/backup.log`.

## Step 6 — Restore check (monthly, plus after the first backup)

Run the restore check once right after the first backup, then monthly
(1st of the month, 03:30 server time). It downloads the newest backup
and proves it restores — into a scratch database that is dropped
afterwards. It never writes to the live database.

Manual run:

```
bash scripts/backup-restore-check.sh
```

Success looks like:

```
[...] Newest backup: gotoday-2026-12-27.dump
[...] Dump structure OK: it is a valid pg_dump containing the images table (photos) and the events table.
[...] Restoring gotoday-2026-12-27.dump into scratch database gotoday_restore_check_12345 ...
[...] Restored OK: 12345 photos (789012345 bytes) and 266676 events in the scratch database.
[...] Restore check finished OK (full restore)
```

Monthly cron (add with `crontab -e`, next to the backup line):

```
30 3 1 * * bash /opt/gotoday/scripts/backup-restore-check.sh >> /opt/gotoday/backup-restore-check.log 2>&1
```

If the database role cannot create a scratch database, the check prints a
warning and finishes on the dump-structure check alone ("structure only")
— that still proves the backup is a valid pg_dump containing the photos.

## Step 7 — Restore for real (disaster recovery)

Only needed if the live database is lost. **Never restore over the live
database while the app is running.** Restore into a fresh database,
verify it, then switch the app to it.

1. Stop the app first:

```
pkill -f next-server
```

2. Download the backup you want (replace the date). This reuses the
   backup scripts' own setup, so it reads the credentials from the env file:

```
bash -c 'source /opt/gotoday/scripts/backup-lib.sh; require_env B2_BUCKET B2_KEY_ID B2_APPLICATION_KEY B2_ENDPOINT; setup_rclone; rclone copy "b2:$B2_BUCKET/gotoday/gotoday-2026-12-27.dump" /tmp/gotoday-restore.dump'
```

3. Create a fresh database and restore into it (replace `gotoday_restored`
   with the name you want; use the same connection details as `DATABASE_URL`
   but with the new database name):

```
createdb -d "postgres://gotoday:PASSWORD@localhost:5432/postgres" gotoday_restored
```

```
pg_restore --no-owner --no-privileges -d "postgres://gotoday:PASSWORD@localhost:5432/gotoday_restored" /tmp/gotoday-restore.dump
```

4. Verify the restored database (row counts should look sane), then point
   `DATABASE_URL` in `/opt/gotoday/.env.local` at the restored database
   and restart the app (`npm start` from `/opt/gotoday`, or however the app
   is normally started on the box).

## Troubleshooting

- `missing required configuration: B2_BUCKET, ...` — a variable is not in
  `/opt/gotoday/.env.local` (or has a typo). Check the names against the
  table above.
- `rclone not found` — install rclone (Step 2).
- `pg_dump failed` — check `DATABASE_URL` and that the database is
  reachable. The box uses `PGSSLMODE=require` (self-signed certificate).
- `rclone upload failed` / `rclone download failed` — check `B2_BUCKET`,
  `B2_KEY_ID`, `B2_APPLICATION_KEY` and `B2_ENDPOINT`. The endpoint must
  match the bucket's region (copy it from the bucket page, Step 1).
- `S3: CreateBucket ... AccessDenied: not entitled` (during upload) —
  rclone tried to check for / create the bucket, but the `gotoday-backup`
  application key is scoped to the one bucket and can never create
  buckets. The scripts set `RCLONE_CONFIG_B2_NO_CHECK_BUCKET=true` in
  `setup_rclone()` (`scripts/backup-lib.sh`) to skip that check — if you
  see this error, the box is running an older copy of the script; pull the
  latest code.
- `Location constraint specifies another region` (during upload) — the
  rclone on the box is too old and does not know the `Backblaze` S3
  provider mode (Ubuntu 24.04's apt build, v1.66, is one). Install the
  current rclone with the official installer (Step 2).
- `the dump does not contain the images table` — something is wrong with
  the dump; do not trust that backup, report it.
- `could not create a scratch database` (restore check) — the database
  role may not have `CREATEDB`. The structure check still proves the dump
  is valid; the full-restore proof needs a role that can create databases.
- `pruning old backups failed` (a warning, not a failure) — the new backup
  is safe; check rclone access to the bucket. Old backups will be pruned
  on the next run.
