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

## AI answered by the operator session (no API credit)

`node runner.mjs --once --ai=session` (or `AI_MODE=session`) runs the same jobs, but the AI calls of the screen
(`POST /api/claude`) are intercepted in the headless browser and never reach the platform's AI proxy. Each call is
written to `AI_QUEUE_DIR` (default `./ai-queue`) as `<id>.req.json` and a readable `<id>.prompt.md` (with its PDF or
image attachments decoded), and the runner waits until the session that operates it (e.g. a Claude Code session)
writes `<id>.res.md` (the answer text), `<id>.res.json` (a full Messages API body) or `<id>.err.txt` (fail the call).
Live SAP checks that the API would run through the MCP connector are done by that session, read-only.

- Only the runs of this runner use it; the platform UI keeps using the AI proxy (and its API credit).
- A job takes longer (one session turn per AI call): the default time per case is 240 minutes in this mode.
- Answered calls are listed in `ai-queue/usage.jsonl`; record them in `ai_usage_events` with model
  `claude-session` and cost 0 so the case's Costs tab shows them.
- The queue folder holds the requests as sent, tokens of the live SAP servers included: keep it private.

## Notes

- One case at a time; a job that stops answering for 30 minutes is retried once, then marked failed.
- The automation user is an internal admin account of the platform; its AI usage appears in each case's Costs tab.
- `DEBUG_SHOTS=1` saves a screenshot every 10 seconds (troubleshooting only).
- Revoke a key: `update ops_tokens set revoked = true where token_hash = '<sha-256>'`.

## SAP implementation jobs (kind `sap_impl`)

The same runner can run blueprint objects of a case in SAP (the SAP implementation tab's "Run selected", same
validations and `/api/adt-write` checks, same transport handling: the first write to a package other than `$TMP`
creates the case's workbench transport).

- Use a separate key with scope `implementation` (an `analysis` key never claims these jobs):
  `RUNNER_KEY_FILE=./runner-impl.key node runner.mjs --new-key`, then register its SHA-256 in `ops_tokens`
  with `scope = 'implementation'` and a short `expires_at`.
- Queue a job (admins): `select * from sap_impl_enqueue('<case id>', array['<blueprint object id>', ...]);`
  A job is tried once (`max_attempts = 1`): a retry could write the objects twice.
- Run: `RUNNER_KEY_FILE=./runner-impl.key node runner.mjs --once` (add `--ai=session` to answer the code
  generation from the operator session).
- The case opens with `?case=<id>&autorun=<job>&autorun_kind=sap_impl` on the SAP implementation tab. The SAP
  environment, package and transport are the case's own settings. The job's `detail` holds each object's status, the
  transport and the last lines of the run log.
