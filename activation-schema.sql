-- Multi-tenant activation system

CREATE TABLE IF NOT EXISTS groups (
  chatId TEXT PRIMARY KEY,
  chatTitle TEXT,
  activatedAt INTEGER,
  activatedBy INTEGER,
  activatedByUsername TEXT,
  paidAmount REAL,
  paymentTx TEXT, -- Solana transaction signature
  paymentWallet TEXT, -- Payer's wallet
  expiresAt INTEGER, -- NULL = lifetime
  status TEXT DEFAULT 'pending', -- pending, active, expired
  adminIds TEXT, -- comma-separated
  createdAt INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chatId TEXT NOT NULL,
  checkedAt INTEGER NOT NULL,
  foundTx TEXT,
  FOREIGN KEY (chatId) REFERENCES groups(chatId)
);

-- Add group_id to all existing tables
-- (We'll use chatId as the group identifier)

ALTER TABLE proposals ADD COLUMN groupId TEXT;
ALTER TABLE votes ADD COLUMN groupId TEXT;
ALTER TABLE tasks ADD COLUMN groupId TEXT;
ALTER TABLE goals ADD COLUMN groupId TEXT;
ALTER TABLE roles ADD COLUMN groupId TEXT;
ALTER TABLE activity ADD COLUMN groupId TEXT;

-- Indexes for multi-tenant queries
CREATE INDEX IF NOT EXISTS idx_proposals_group ON proposals(groupId, status);
CREATE INDEX IF NOT EXISTS idx_tasks_group ON tasks(groupId, status);
CREATE INDEX IF NOT EXISTS idx_goals_group ON goals(groupId, status);
CREATE INDEX IF NOT EXISTS idx_roles_group ON roles(groupId);
CREATE INDEX IF NOT EXISTS idx_activity_group ON activity(groupId, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_groups_status ON groups(status);
