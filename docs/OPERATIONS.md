# Operations runbook

## Where state lives

| Path | Contents | Sensitivity |
| --- | --- | --- |
| `$ALO_GATEWAY_DATA_DIR/alo_gateway_store.json` | keys (hashed), accounts (encrypted secrets), ledger, audit log, video jobs | high |
| `$ALO_GATEWAY_DATA_DIR/.alo_gateway_master.key` | AES-256 master key | critical |
| `$ALO_LOG_DIR/server_audit.log` | redacted audit trail | medium |
| `memory.json` | console memory entries | medium |

The store is **useless without the master key**, and the key alone does not
restore the store. Back up both, together, atomically.

## Backup

```bash
node scripts/backup-gateway-data.mjs /var/lib/alo-ai /var/backups/alo-ai
```

The script:

1. refuses to run if there is no store (fresh install);
2. archives the store **and** the key into one tarball;
3. sets mode `0600` on the archive;
4. verifies the archive is readable (`tar -tzf`);
5. writes a `.sha256` checksum.

Schedule it daily and copy it off-host:

```cron
15 3 * * * cd /var/www/alo-ai && node scripts/backup-gateway-data.mjs /var/lib/alo-ai /var/backups/alo-ai >> /var/log/alo-backup.log 2>&1
```

**Verify restores, not just backups.** A monthly restore into a scratch
directory is the only proof the archive works:

```bash
node scripts/restore-gateway-data.mjs /var/backups/alo-ai/alo-gateway-<stamp>.tar.gz /tmp/restore-check --force
```

## Restore

```bash
pm2 stop alo-ai
node scripts/restore-gateway-data.mjs /var/backups/alo-ai/<archive>.tar.gz /var/lib/alo-ai --force
chmod 600 /var/lib/alo-ai/.alo_gateway_master.key /var/lib/alo-ai/alo_gateway_store.json
pm2 start alo-ai
curl -H "x-alo-admin-token: $ALO_ADMIN_TOKEN" http://127.0.0.1:3000/api/gateway/state
```

The script refuses to overwrite a live store without `--force`. Take a backup of
the current state first even when restoring, so the restore itself is reversible.

## Master key precedence and rotation

If a master key file exists, it is used **even when `ALO_GATEWAY_SECRET` is set**,
and the server logs a warning. This is intentional: switching keys silently would
make every stored provider credential undecryptable.

To move from a key file to `ALO_GATEWAY_SECRET` (or rotate the key) — do this
deliberately:

1. Back up the store and key.
2. Stop the app.
3. Re-encrypt offline (or simpler: plan to re-enter provider credentials).
4. Set `ALO_GATEWAY_SECRET` and remove the key file only when you intend the new
   key to take effect.
5. Start the app and verify `/api/credentials` returns the expected providers.
6. Revoke and re-issue any ALO keys that were exposed.

Never delete `.alo_gateway_master.key` while the store still holds data encrypted
with it. Losing the key means re-entering every provider credential.

## Quota incidents

Symptom: a client gets `429` with `daily_token_quota_exceeded`.

```bash
curl -H "x-alo-admin-token: $ALO_ADMIN_TOKEN" http://127.0.0.1:3000/api/gateway/state \
  | jq '.state.keys[] | {name, usedTokensToday, dailyTokenQuota, usageDayKey}'
```

- Counters roll at **UTC midnight**. A key with `usageDayKey` from yesterday
  resets automatically on the next request.
- Legacy records created before `usageDayKey` existed adopt today's date
  **without** zeroing their counter, so migration cannot grant a free reset.
- Raise the quota on the key, or raise the account-level limit, from the console.

## Rate-limit incidents

`TRUST_PROXY` must match the real number of proxy hops. If it is too high, a
client can spoof `X-Forwarded-For` and get a fresh bucket per request. If it is
too low, every client shares the proxy's IP and they throttle each other.

## Sandbox failures

If sandbox calls fail immediately:

```bash
node --version              # must support --permission (22.x)
which unshare && unshare -rn true && echo "netns ok"
```

Without `unshare`, the sandbox still runs with filesystem containment but keeps
network access. Install `util-linux` to restore full isolation.

## Logs

```bash
tail -f $ALO_LOG_DIR/server_audit.log
pm2 logs alo-ai --lines 200
```

Secrets are redacted before they reach the audit log. If you ever see a raw key
in a log, treat it as an incident: rotate that key and file a bug.

## Incident: suspected credential exposure

1. Rotate `ALO_ADMIN_TOKEN` — this also invalidates every console session.
2. Revoke and re-issue affected ALO keys (`POST /api/gateway/keys`, delete the old).
3. Rotate affected provider keys at the provider, then re-enter them via
   `/api/credentials`.
4. If the master key may be compromised, follow the rotation procedure above.
5. Preserve logs before rotating anything that would overwrite them.
