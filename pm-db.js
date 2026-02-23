import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const db = new Database(path.join(__dirname, 'order-pm.db'));

// Initialize schema
const schema = fs.readFileSync(path.join(__dirname, 'pm-schema.sql'), 'utf8');
db.exec(schema);

// Activity logger helper
function logActivity(type, userId, username, targetId = null, details = null, groupId = null) {
  const stmt = db.prepare('INSERT INTO activity (type, userId, username, targetId, details, timestamp, groupId) VALUES (?, ?, ?, ?, ?, ?, ?)');
  stmt.run(type, userId, username, targetId, details, Date.now(), groupId);
}

// PROPOSALS
export const ProposalDB = {
  createPending(proposal) {
    const stmt = db.prepare(`
      INSERT INTO proposals (id, title, description, author, authorId, submittedAt, status)
      VALUES (?, ?, ?, ?, ?, ?, 'pending')
    `);
    stmt.run(proposal.id, proposal.title, proposal.description, proposal.author, proposal.authorId, proposal.submittedAt);
    logActivity('proposal_created', proposal.authorId, proposal.author, proposal.id, proposal.title);
  },

  getPending() {
    return db.prepare('SELECT * FROM proposals WHERE status = ?').all('pending');
  },

  approveProposal(proposalId, approvedBy, expiresAt) {
    const stmt = db.prepare(`
      UPDATE proposals 
      SET status = 'active', approvedAt = ?, approvedBy = ?, expiresAt = ?
      WHERE id = ? AND status = 'pending'
    `);
    stmt.run(Date.now(), approvedBy, expiresAt, proposalId);
    logActivity('proposal_approved', approvedBy, 'admin', proposalId);
  },

  setMessageId(proposalId, messageId) {
    const stmt = db.prepare('UPDATE proposals SET messageId = ? WHERE id = ?');
    stmt.run(messageId, proposalId);
  },

  deletePending(proposalId) {
    const stmt = db.prepare('DELETE FROM proposals WHERE id = ? AND status = ?');
    stmt.run(proposalId, 'pending');
  },

  getActive() {
    return db.prepare('SELECT * FROM proposals WHERE status = ?').all('active');
  },

  getById(proposalId) {
    return db.prepare('SELECT * FROM proposals WHERE id = ?').get(proposalId);
  },

  getVotes(proposalId) {
    const votes = db.prepare('SELECT userId, vote FROM votes WHERE proposalId = ?').all(proposalId);
    const result = { for: [], against: [], abstain: [] };
    for (const v of votes) {
      result[v.vote].push(v.userId);
    }
    return result;
  },

  vote(proposalId, userId, vote) {
    const stmt = db.prepare('INSERT INTO votes (proposalId, userId, vote) VALUES (?, ?, ?)');
    stmt.run(proposalId, userId, vote);
  },

  hasVoted(proposalId, userId) {
    const stmt = db.prepare('SELECT 1 FROM votes WHERE proposalId = ? AND userId = ?');
    return stmt.get(proposalId, userId) !== undefined;
  },

  closeProposal(proposalId, result) {
    const stmt = db.prepare(`
      UPDATE proposals 
      SET status = 'closed',
          resultPassed = ?,
          resultQuorumMet = ?,
          resultQuorumRequired = ?,
          resultTotalVotes = ?,
          resultForCount = ?,
          resultAgainstCount = ?,
          resultAbstainCount = ?,
          resultClosedAt = ?
      WHERE id = ?
    `);
    stmt.run(
      result.passed ? 1 : 0,
      result.quorumMet ? 1 : 0,
      result.quorumRequired,
      result.totalVotes,
      result.forCount,
      result.againstCount,
      result.abstainCount,
      result.closedAt,
      proposalId
    );
    logActivity('proposal_closed', 0, 'system', proposalId, `Passed: ${result.passed}`);
  },
};

// TASKS
export const TaskDB = {
  create(task) {
    const id = `T${Date.now()}`;
    const stmt = db.prepare(`
      INSERT INTO tasks (id, title, description, createdBy, createdById, createdAt, status, priority, tags, groupId)
      VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)
    `);
    stmt.run(id, task.title, task.description, task.createdBy, task.createdById, Date.now(), task.priority || 'normal', task.tags || '', task.groupId || null);
    logActivity('task_created', task.createdById, task.createdBy, id, task.title, task.groupId);
    return id;
  },

  assign(taskId, userId, username, assignedBy) {
    const stmt = db.prepare('UPDATE tasks SET assignedTo = ?, assignedToId = ? WHERE id = ?');
    stmt.run(username, userId, taskId);
    logActivity('task_assigned', assignedBy, 'admin', taskId, `to @${username}`);
  },

  complete(taskId, userId, username) {
    const stmt = db.prepare('UPDATE tasks SET status = ?, completedAt = ? WHERE id = ?');
    stmt.run('done', Date.now(), taskId);
    logActivity('task_completed', userId, username, taskId);
  },

  updateStatus(taskId, status, userId, username) {
    const stmt = db.prepare('UPDATE tasks SET status = ? WHERE id = ?');
    stmt.run(status, taskId);
    logActivity('task_status_changed', userId, username, taskId, status);
  },

  getById(taskId) {
    return db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
  },

  getAll(filters = {}) {
    let query = 'SELECT * FROM tasks WHERE 1=1';
    const params = [];

    if (filters.status) {
      query += ' AND status = ?';
      params.push(filters.status);
    }
    if (filters.assignedToId) {
      query += ' AND assignedToId = ?';
      params.push(filters.assignedToId);
    }
    query += ' ORDER BY createdAt DESC';

    return db.prepare(query).all(...params);
  },

  getStats() {
    const total = db.prepare('SELECT COUNT(*) as count FROM tasks').get().count;
    const open = db.prepare('SELECT COUNT(*) as count FROM tasks WHERE status = ?').get('open').count;
    const inProgress = db.prepare('SELECT COUNT(*) as count FROM tasks WHERE status = ?').get('in_progress').count;
    const done = db.prepare('SELECT COUNT(*) as count FROM tasks WHERE status = ?').get('done').count;
    return { total, open, inProgress, done, completion: total > 0 ? Math.round((done / total) * 100) : 0 };
  },
};

// GOALS
export const GoalDB = {
  create(goal) {
    const id = `G${Date.now()}`;
    const stmt = db.prepare(`
      INSERT INTO goals (id, title, description, targetDate, createdBy, createdById, createdAt, status, progress)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'active', 0)
    `);
    stmt.run(id, goal.title, goal.description, goal.targetDate, goal.createdBy, goal.createdById, Date.now());
    logActivity('goal_created', goal.createdById, goal.createdBy, id, goal.title);
    return id;
  },

  updateProgress(goalId, progress, userId, username) {
    const stmt = db.prepare('UPDATE goals SET progress = ? WHERE id = ?');
    stmt.run(progress, goalId);
    logActivity('goal_progress_updated', userId, username, goalId, `${progress}%`);

    if (progress >= 100) {
      const completeStmt = db.prepare('UPDATE goals SET status = ?, completedAt = ? WHERE id = ?');
      completeStmt.run('completed', Date.now(), goalId);
      logActivity('goal_completed', userId, username, goalId);
    }
  },

  getActive() {
    return db.prepare('SELECT * FROM goals WHERE status = ? ORDER BY targetDate ASC').all('active');
  },

  getAll() {
    return db.prepare('SELECT * FROM goals ORDER BY createdAt DESC').all();
  },

  getById(goalId) {
    return db.prepare('SELECT * FROM goals WHERE id = ?').get(goalId);
  },

  getStats() {
    const total = db.prepare('SELECT COUNT(*) as count FROM goals').get().count;
    const active = db.prepare('SELECT COUNT(*) as count FROM goals WHERE status = ?').get('active').count;
    const completed = db.prepare('SELECT COUNT(*) as count FROM goals WHERE status = ?').get('completed').count;
    const avgProgress = db.prepare('SELECT AVG(progress) as avg FROM goals WHERE status = ?').get('active').avg || 0;
    return { total, active, completed, avgProgress: Math.round(avgProgress) };
  },
};

// ROLES
export const RoleDB = {
  assign(userId, username, role, assignedBy) {
    const stmt = db.prepare('INSERT OR REPLACE INTO roles (userId, username, role, assignedBy, assignedAt) VALUES (?, ?, ?, ?, ?)');
    stmt.run(userId, username, role, assignedBy, Date.now());
    logActivity('role_assigned', assignedBy, 'admin', userId.toString(), `@${username} → ${role}`);
  },

  remove(userId, role, removedBy) {
    const stmt = db.prepare('DELETE FROM roles WHERE userId = ? AND role = ?');
    stmt.run(userId, role);
    logActivity('role_removed', removedBy, 'admin', userId.toString(), role);
  },

  getByUser(userId) {
    return db.prepare('SELECT role FROM roles WHERE userId = ?').all(userId).map(r => r.role);
  },

  getByRole(role) {
    return db.prepare('SELECT userId, username FROM roles WHERE role = ?').all(role);
  },

  getAll() {
    return db.prepare('SELECT * FROM roles ORDER BY assignedAt DESC').all();
  },

  getAllRoles() {
    return db.prepare('SELECT DISTINCT role FROM roles').all().map(r => r.role);
  },
};

// ACTIVITY
export const ActivityDB = {
  getRecent(limit = 20) {
    return db.prepare('SELECT * FROM activity ORDER BY timestamp DESC LIMIT ?').all(limit);
  },

  getByUser(userId, limit = 20) {
    return db.prepare('SELECT * FROM activity WHERE userId = ? ORDER BY timestamp DESC LIMIT ?').all(userId, limit);
  },
};

export default db;
