-- the epic's own status (N / W / R / C through the status mapping), for the anken switcher; filled by the next sync
ALTER TABLE anken ADD COLUMN status VARCHAR;
