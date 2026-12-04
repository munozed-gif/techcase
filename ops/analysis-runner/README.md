# Arena analysis runner

Runs the queued case analyses (Project → Cases → **Analyze cases**, or jobs queued by an operator) with the
platform's own code: a headless browser signs in as the platform automation user ("Arena Automatización"),
opens each case at `?case=<id>&autorun=<job>` and the Specification tab runs **Run all analysis** exactly as
a consultant would. The result (or the step where it stopped) is reported back to the job and shown in the
platform.

Analyzing a case by hand from its Specification tab keeps working as before; the runner only processes the queue.

## Install on the VM (Ubuntu)

```bash
cd ~/techcase && git pull
cd ops/analysis-runner
npm install
npx playwright install --with-deps chromium
```

Create the runner key (stays on the VM, file `runner.key`, mode 600) and copy the SHA-256 it prints:

```bash
node runner.mjs --new-key
```

Register that SHA-256 in the platform (an administrator with database access, or ask Claude): a row in
`public.ops_tokens` with `scope = 'analysis'` and an expiry date. Only the hash is stored; the key never leaves the VM.

Settings — `runner.env` in this folder:

```
ARENA_SUPABASE_REF=xwiduokkkoaxrhfyuwye
ARENA_APP_URL=https://www.arenasolutionsplatform.com
RUNNER_NAME=arena-vm
JOB_TIMEOUT_MIN=45
POLL_SECONDS=30
```

Try it once (processes the queue and exits):

```bash
node runner.mjs --once
```

## Run it as a service

`/etc/systemd/system/arena-analysis-runner.service`:

```
[Unit]
Description=Arena analysis runner
After=network-online.target

[Service]
User=<vm user>
WorkingDirectory=/home/<vm user>/techcase/ops/analysis-runner
ExecStart=/usr/bin/node runner.mjs
Restart=always
RestartSec=20

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now arena-analysis-runner
journalctl -u arena-analysis-runner -f
```

The platform shows the runner as online in **Analyze cases** while it polls. Per-job logs (and screenshots of failed
runs) are in `logs/`.

## Notes

- One case at a time; a job that stops answering for 30 minutes is retried once, then marked failed.
- The automation user is an internal admin account of the platform; its AI usage appears in each case's Costs tab.
- `DEBUG_SHOTS=1` saves a screenshot every 10 seconds (troubleshooting only).
- Revoke a key: `update ops_tokens set revoked = true where token_hash = '<sha-256>'`.
