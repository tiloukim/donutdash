-- Last automatic APK update attempt each register reports with its heartbeat
-- (JSON: at, trigger, from, to, result, detail). Shown on Admin → Devices so a
-- register that didn't update says why.
alter table dd_pos_devices add column if not exists auto_update_status text;
