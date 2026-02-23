import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const db = new Database(path.join(__dirname, 'governance.db'));

// Initialize tables
db.exec(`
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

  CREATE INDEX IF NOT EXISTS idx_proposals_status ON proposals(status);
  CREATE INDEX IF NOT EXISTS idx_votes_proposal ON votes(proposalId);
`);

export const ProposalDB = {
  // Create a new pending proposal
  createPending(proposal) {
    const stmt = db.prepare(`
      INSERT INTO proposals (id, title, description, author, authorId, submittedAt, status)
      VALUES (?, ?, ?, ?, ?, ?, 'pending')
    `);
    stmt.run(proposal.id, proposal.title, proposal.description, proposal.author, proposal.authorId, proposal.submittedAt);
  },

  // Get all pending proposals
  getPending() {
    return db.prepare('SELECT * FROM proposals WHERE status = ?').all('pending');
  },

  // Approve a proposal
  approveProposal(proposalId, approvedBy, expiresAt) {
    const stmt = db.prepare(`
      UPDATE proposals 
      SET status = 'active', approvedAt = ?, approvedBy = ?, expiresAt = ?
      WHERE id = ? AND status = 'pending'
    `);
    stmt.run(Date.now(), approvedBy, expiresAt, proposalId);
  },

  // Set message ID after posting
  setMessageId(proposalId, messageId) {
    const stmt = db.prepare('UPDATE proposals SET messageId = ? WHERE id = ?');
    stmt.run(messageId, proposalId);
  },

  // Delete pending proposal
  deletePending(proposalId) {
    const stmt = db.prepare('DELETE FROM proposals WHERE id = ? AND status = ?');
    stmt.run(proposalId, 'pending');
  },

  // Get all active proposals
  getActive() {
    return db.prepare('SELECT * FROM proposals WHERE status = ?').all('active');
  },

  // Get a proposal by ID
  getById(proposalId) {
    return db.prepare('SELECT * FROM proposals WHERE id = ?').get(proposalId);
  },

  // Get votes for a proposal
  getVotes(proposalId) {
    const votes = db.prepare('SELECT userId, vote FROM votes WHERE proposalId = ?').all(proposalId);
    const result = { for: [], against: [], abstain: [] };
    for (const v of votes) {
      result[v.vote].push(v.userId);
    }
    return result;
  },

  // Record a vote
  vote(proposalId, userId, vote) {
    const stmt = db.prepare('INSERT INTO votes (proposalId, userId, vote) VALUES (?, ?, ?)');
    stmt.run(proposalId, userId, vote);
  },

  // Check if user has voted
  hasVoted(proposalId, userId) {
    const stmt = db.prepare('SELECT 1 FROM votes WHERE proposalId = ? AND userId = ?');
    return stmt.get(proposalId, userId) !== undefined;
  },

  // Close a proposal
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
  },
};

export default db;
