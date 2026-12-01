-- DB-level guard used by the posting engine: inserting NULL aborts the whole batch (rollback).
CREATE TABLE balance_check (ok INTEGER NOT NULL);

-- An entry can be reversed at most once (race-safe).
CREATE UNIQUE INDEX uq_je_reverses ON journal_entries(reverses_entry_id) WHERE reverses_entry_id IS NOT NULL;

-- Party sub-ledger lines must sit on a control account and vice versa.
CREATE TRIGGER trg_jl_party_control BEFORE INSERT ON journal_lines
WHEN (NEW.party_type IS NOT NULL) != (SELECT is_control FROM chart_of_accounts WHERE id = NEW.account_id)
BEGIN SELECT RAISE(ABORT, 'party lines must use a control account, and control accounts require a party'); END;
