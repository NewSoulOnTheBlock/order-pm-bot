-- Project Management + Governance Schema

-- Proposals (existing)
CREATE TABLE IF NOT EXISTS proposals (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  author TEXT NOT NULL,
  authorId INTEGER NOT NULL,
  approvedAt INTEGER,
  approvedBy INTEGER,
  submittedAt INTEGER NOT NULL,
  expiresAt INTEGER,
  messageId INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  resultPassed INTEGER,
  resultQuorumMet INTEGER,
  resultQuorumRequired INTEGER,
  resultTotalVotes INTEGER,
  resultForCount INTEGER,
  resultAgainstCount INTEGER,
  resultAbstainCount INTEGER,
  resultClosedAt INTEGER
);

CREATE TABLE IF NOT EXISTS votes (
  proposalId TEXT NOT NULL,
  userId INTEGER NOT NULL,
  vote TEXT NOT NULL,
  votedAt INTEGER NOT NULL DEFAULT (strftime('%s', 'now') * 1000),
  PRIMARY KEY (proposalId, userId),
  FOREIGN KEY (proposalId) REFERENCES proposals(id)
);

-- Tasks
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  createdBy TEXT NOT NULL,
  createdById INTEGER NOT NULL,
  assignedTo TEXT,
  assignedToId INTEGER,
  createdAt INTEGER NOT NULL,
  completedAt INTEGER,
  dueDate INTEGER,
  priority TEXT DEFAULT 'normal', -- low, normal, high, urgent
  status TEXT NOT NULL DEFAULT 'open', -- open, in_progress, blocked, done
  tags TEXT -- comma-separated
);

-- Goals
CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT,
  targetDate INTEGER,
  createdBy TEXT NOT NULL,
  createdById INTEGER NOT NULL,
  createdAt INTEGER NOT NULL,
  progress INTEGER DEFAULT 0, -- 0-100
  status TEXT NOT NULL DEFAULT 'active', -- active, completed, cancelled
  completedAt INTEGER
);

-- Roles
CREATE TABLE IF NOT EXISTS roles (
  userId INTEGER NOT NULL,
  username TEXT NOT NULL,
  role TEXT NOT NULL,
  assignedBy INTEGER NOT NULL,
  assignedAt INTEGER NOT NULL,
  PRIMARY KEY (userId, role)
);

-- Activity log (for audit trail)
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL, -- task_created, task_completed, goal_set, proposal_approved, etc.
  userId INTEGER NOT NULL,
  username TEXT NOT NULL,
  targetId TEXT, -- task/goal/proposal ID
  details TEXT,
  timestamp INTEGER NOT NULL
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_proposals_status ON proposals(status);
CREATE INDEX IF NOT EXISTS idx_votes_proposal ON votes(proposalId);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_tasks_assigned ON tasks(assignedToId);
CREATE INDEX IF NOT EXISTS idx_goals_status ON goals(status);
CREATE INDEX IF NOT EXISTS idx_activity_timestamp ON activity(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_activity_user ON activity(userId);
