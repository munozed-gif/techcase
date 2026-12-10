# Real time: reconstruction of past work

`effort_events` is filled live from the platform (AI calls, SAP writes, jobs, active consultant time).
Work done before tracking existed can be reconstructed, marked `reconstructed = true`:

1. `session_ai_events.py` — AI calls answered by the session runner (`usage.jsonl` of each AI queue
   folder, with the real duration and the object named in the prompt) → JSON rows to insert.
2. In SQL, for the case:
   - `ai_usage_events` not already in the session log → `ai:<feature>`, duration estimated from output tokens;
   - `sap_action_tickets` → `sap:write` per object;
   - the time from the previous step to each write (max 20 min) → `sap:object` for that object;
   - job windows and session steps less than 10 min apart → `run:automated` (development when the run wrote to SAP).
3. Objects whose names differ from the activity titles are linked by setting `activity_id`.

Consultant time cannot be reconstructed (there is no record of interaction), so factor proposals stay
blocked until consultant time is measured on completed activities.
