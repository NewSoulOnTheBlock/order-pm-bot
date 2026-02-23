import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const db = new Database(path.join(__dirname, 'order-pm.db'));

// Initialize activation schema
const activationSchema = fs.readFileSync(path.join(__dirname, 'activation-schema.sql'), 'utf8');
try {
  db.exec(activationSchema);
} catch (err) {
  // Tables might already exist, ignore
  console.log('Activation schema already exists or partial update applied');
}

export const GroupDB = {
  /**
   * Register a new group (pending activation)
   */
  register(chatId, chatTitle, adminId, adminUsername) {
    const existing = this.get(chatId);
    if (existing) return existing;

    const stmt = db.prepare(`
      INSERT INTO groups (chatId, chatTitle, activatedBy, activatedByUsername, status, createdAt, adminIds)
      VALUES (?, ?, ?, ?, 'pending', ?, ?)
    `);
    
    stmt.run(chatId, chatTitle, adminId, adminUsername, Date.now(), adminId.toString());
    return this.get(chatId);
  },

  /**
   * Get group by chatId
   */
  get(chatId) {
    const stmt = db.prepare('SELECT * FROM groups WHERE chatId = ?');
    return stmt.get(chatId.toString());
  },

  /**
   * Activate a group after payment verification
   */
  activate(chatId, paymentData) {
    const stmt = db.prepare(`
      UPDATE groups
      SET status = 'active',
          activatedAt = ?,
          paidAmount = ?,
          paymentTx = ?,
          paymentWallet = ?,
          expiresAt = NULL
      WHERE chatId = ?
    `);
    
    stmt.run(
      paymentData.timestamp || Date.now(),
      paymentData.amount,
      paymentData.tx,
      paymentData.wallet,
      chatId.toString()
    );
  },

  /**
   * Check if group is active
   */
  isActive(chatId) {
    const group = this.get(chatId);
    if (!group) return false;
    if (group.status !== 'active') return false;
    if (group.expiresAt && group.expiresAt < Date.now()) return false;
    return true;
  },

  /**
   * Get all active groups
   */
  getActive() {
    const stmt = db.prepare('SELECT * FROM groups WHERE status = ? AND (expiresAt IS NULL OR expiresAt > ?)');
    return stmt.all('active', Date.now());
  },

  /**
   * Get all pending groups
   */
  getPending() {
    const stmt = db.prepare('SELECT * FROM groups WHERE status = ?');
    return stmt.all('pending');
  },

  /**
   * Log payment check attempt
   */
  logPaymentCheck(chatId, foundTx = null) {
    const stmt = db.prepare('INSERT INTO payment_checks (chatId, checkedAt, foundTx) VALUES (?, ?, ?)');
    stmt.run(chatId.toString(), Date.now(), foundTx);
  },

  /**
   * Get admin IDs for a group
   */
  getAdminIds(chatId) {
    const group = this.get(chatId);
    if (!group || !group.adminIds) return [];
    return group.adminIds.split(',').map(id => parseInt(id.trim())).filter(Boolean);
  },

  /**
   * Add admin to group
   */
  addAdmin(chatId, adminId) {
    const group = this.get(chatId);
    if (!group) return false;

    const adminIds = this.getAdminIds(chatId);
    if (adminIds.includes(adminId)) return true;

    adminIds.push(adminId);
    const stmt = db.prepare('UPDATE groups SET adminIds = ? WHERE chatId = ?');
    stmt.run(adminIds.join(','), chatId.toString());
    return true;
  },

  /**
   * Update group settings
   */
  updateSettings(chatId, settings) {
    const sets = [];
    const values = [];

    if (settings.chatTitle !== undefined) {
      sets.push('chatTitle = ?');
      values.push(settings.chatTitle);
    }

    if (settings.expiresAt !== undefined) {
      sets.push('expiresAt = ?');
      values.push(settings.expiresAt);
    }

    if (sets.length === 0) return false;

    values.push(chatId.toString());
    const stmt = db.prepare(`UPDATE groups SET ${sets.join(', ')} WHERE chatId = ?`);
    stmt.run(...values);
    return true;
  },

  /**
   * Get stats
   */
  getStats() {
    const total = db.prepare('SELECT COUNT(*) as count FROM groups').get().count;
    const active = db.prepare('SELECT COUNT(*) as count FROM groups WHERE status = ?').get('active').count;
    const pending = db.prepare('SELECT COUNT(*) as count FROM groups WHERE status = ?').get('pending').count;
    const revenue = db.prepare('SELECT SUM(paidAmount) as sum FROM groups WHERE status = ?').get('active').sum || 0;

    return { total, active, pending, revenue };
  },
};

export default GroupDB;
