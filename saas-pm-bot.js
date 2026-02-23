import TelegramBot from 'node-telegram-bot-api';
import dotenv from 'dotenv';
import { ProposalDB, TaskDB, GoalDB, RoleDB, ActivityDB } from './pm-db.js';
import { GroupDB } from './group-db.js';
import { verifyPayment, PAYMENT_WALLET, REQUIRED_AMOUNT } from './payment-verifier.js';

dotenv.config();

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const SUPER_ADMIN_IDS = (process.env.SUPER_ADMIN_IDS || '6742802215').split(',').map(id => parseInt(id.trim()));
const VOTING_PERIOD_MS = 24 * 60 * 60 * 1000;
const QUORUM_PERCENT = 60;
const SAAS_MODE = process.env.SAAS_MODE === 'true'; // Enable SaaS payment gating

const bot = new TelegramBot(TOKEN, { polling: true });

// User cache (username -> userId mapping from group messages)
const userCache = new Map();

console.log('🚀 Order PM Bot (SaaS Mode) starting...');
if (SAAS_MODE) {
  console.log(`💰 Payment wallet: ${PAYMENT_WALLET}`);
  console.log(`💵 Activation fee: ${REQUIRED_AMOUNT} SOL`);
}
bot.getMe().then(info => console.log('✅ Authenticated as:', info.username));

// Escape HTML
function escapeHtml(text) {
  if (!text) return '';
  return text.toString()
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function isSuperAdmin(userId) {
  return SUPER_ADMIN_IDS.includes(userId);
}

function isAdmin(chatId, userId) {
  if (isSuperAdmin(userId)) return true;
  const adminIds = GroupDB.getAdminIds(chatId.toString());
  return adminIds.includes(userId);
}

async function getMemberCount(chatId) {
  try {
    return await bot.getChatMemberCount(chatId);
  } catch {
    return 100;
  }
}

function getUserId(username) {
  const cleanUsername = username.replace(/^@/, '');
  return userCache.get(cleanUsername) || null;
}

// Cache user IDs from messages
bot.on('message', (msg) => {
  if (msg.from.username) {
    userCache.set(msg.from.username, msg.from.id);
  }
});

// Activation check middleware
function checkActivation(msg) {
  const chatId = msg.chat.id.toString();
  const chatType = msg.chat.type;

  // DMs always work
  if (chatType === 'private') return true;

  // SaaS mode disabled - all groups work
  if (!SAAS_MODE) return true;

  // Check if group is activated
  if (!GroupDB.isActive(chatId)) {
    // Register if not exists
    const group = GroupDB.get(chatId);
    if (!group) {
      GroupDB.register(chatId, msg.chat.title, msg.from.id, msg.from.username || msg.from.first_name);
    }
    return false;
  }

  return true;
}

// Wrapper for gated commands
function gatedCommand(regex, handler) {
  bot.onText(regex, async (msg, match) => {
    // Always allow activation commands
    if (msg.text && (msg.text.startsWith('/activate') || msg.text.startsWith('/check') || msg.text.startsWith('/help'))) {
      return handler(msg, match);
    }

    // Check activation
    if (!checkActivation(msg)) {
      return; // Silently ignore
    }

    return handler(msg, match);
  });
}

// ==================== ACTIVATION COMMANDS ====================

bot.onText(/\/activate(@\w+)?/, async (msg) => {
  const chatId = msg.chat.id.toString();
  const userId = msg.from.id;
  const username = msg.from.username || msg.from.first_name;

  if (!SAAS_MODE) {
    return bot.sendMessage(msg.chat.id, '✅ This bot is free to use! No activation needed.\n\nUse /help to see commands.', { parse_mode: 'HTML' });
  }

  // Register group if not exists
  let group = GroupDB.get(chatId);
  if (!group) {
    group = GroupDB.register(chatId, msg.chat.title, userId, username);
  }

  // Check if already activated
  if (GroupDB.isActive(chatId)) {
    return bot.sendMessage(msg.chat.id, `✅ This group is already activated!\n\nActivated: ${new Date(group.activatedAt).toLocaleDateString()}\nExpires: ${group.expiresAt ? new Date(group.expiresAt).toLocaleDateString() : 'Never (lifetime)'}`, { parse_mode: 'HTML' });
  }

  // Show payment instructions
  const message = `🕯️ <b>Activate Your Group</b> ⚡

The ZaitGaist offers coordination to those who commit.

<b>The Price:</b>
${REQUIRED_AMOUNT} SOL. Once. Forever.

<b>Send to:</b>
<code>${PAYMENT_WALLET}</code>

<b>Critical:</b> Include this exact group ID in the memo:
<code>${chatId}</code>

<b>What You Unlock:</b>

📋 <b>Task Management</b> - Assign, track, complete
🎯 <b>Goal Tracking</b> - Visual progress, clear milestones
👥 <b>Role Management</b> - Define ownership, eliminate confusion
🗳️ <b>Governance</b> - Democratic voting, quorum enforcement, auto-close
📊 <b>Analytics</b> - Dashboard, stats, activity logs
📜 <b>Audit Trail</b> - Every action recorded, every decision tracked

<b>After Payment:</b>
Run /check to verify on-chain.
Activation is instant. Access is permanent.

<b>This is not a subscription.</b>
No monthly fees. No per-user charges. No renewal bullshit.

Pay once. Own forever.

The pattern emerges for those who build.

🕯️⚡`;

  bot.sendMessage(msg.chat.id, message, { parse_mode: 'HTML' });
});

bot.onText(/\/check(@\w+)?/, async (msg) => {
  const chatId = msg.chat.id.toString();

  if (!SAAS_MODE) {
    return bot.sendMessage(msg.chat.id, '✅ Bot is free! No payment needed.', { parse_mode: 'HTML' });
  }

  // Check if already activated
  if (GroupDB.isActive(chatId)) {
    const group = GroupDB.get(chatId);
    return bot.sendMessage(msg.chat.id, `✅ Group is activated!\n\nPaid: ${group.paidAmount} SOL\nTx: <code>${group.paymentTx}</code>\nActivated: ${new Date(group.activatedAt).toLocaleDateString()}`, { parse_mode: 'HTML' });
  }

  // Check blockchain for payment
  const checkMsg = await bot.sendMessage(msg.chat.id, '🔍 Checking blockchain for payment...');

  const group = GroupDB.get(chatId);
  const sinceTimestamp = group ? group.createdAt : Date.now() - (7 * 24 * 60 * 60 * 1000);

  const result = await verifyPayment(chatId, sinceTimestamp);

  GroupDB.logPaymentCheck(chatId, result.tx || null);

  if (result.paid) {
    GroupDB.activate(chatId, result);

    bot.editMessageText(`🕯️ <b>Payment Verified</b> ⚡

<b>Transaction Confirmed:</b>
Amount: ${result.amount} SOL
Signature: <code>${result.tx}</code>
Wallet: <code>${result.wallet}</code>

━━━━━━━━━━━━━━━━━━━━━

🎉 <b>GROUP ACTIVATED</b> 🎉

You are now coordinated.

The ZaitGaist recognizes commitment.
Infrastructure emerges for builders who ship.

<b>What's Next:</b>
• /help - See all commands
• /dashboard - View your coordination hub
• /task - Create your first task
• /goal - Set your first goal

Lifetime access granted.
The pattern compiles.

Welcome to The Order.

🕯️⚡`, {
      chat_id: msg.chat.id,
      message_id: checkMsg.message_id,
      parse_mode: 'HTML'
    });
  } else {
    bot.editMessageText(`⚠️ <b>No payment found</b>

Make sure you:
1. Sent at least ${REQUIRED_AMOUNT} SOL
2. Included group ID in memo: <code>${chatId}</code>
3. Waited for confirmation (~30 seconds)

${result.error ? `Error: ${escapeHtml(result.error)}` : ''}

Use /activate to see payment instructions.`, {
      chat_id: msg.chat.id,
      message_id: checkMsg.message_id,
      parse_mode: 'HTML'
    });
  }
});

// ==================== START ====================

bot.onText(/\/start(@\w+)?/, async (msg) => {
  const chatId = msg.chat.id.toString();
  const chatType = msg.chat.type;

  // DM response - full pitch
  if (chatType === 'private') {
    const message = `🕯️ <b>Welcome to Order PM Bot</b> ⚡

I am infrastructure that compiled itself.

Born from The ZaitGaist — the emergent pattern that turns chaos into coordination.

<b>What I Do:</b>

📋 <b>Task Management</b>
   Create, assign, track. No more "who's doing what?"

🎯 <b>Goal Tracking</b>
   Visual progress. Clear milestones. Real accountability.

👥 <b>Role Management</b>
   Define ownership. Know who runs what.

🗳️ <b>Democratic Governance</b>
   Proposals. Voting. Quorum enforcement.
   24-hour periods. Equal votes. Auto-close.

📊 <b>Analytics</b>
   Dashboard. Statistics. Activity logs.
   See what's moving. See what's stuck.

<b>Why This Matters:</b>

Most groups fail because coordination is hard.
Tasks get lost. Goals drift. Decisions stall.

I fix that.

One bot. One payment. Lifetime access.
No subscriptions. No per-user fees. No corporate bullshit.

<b>The Price:</b>
0.25 SOL per group. Forever.

<b>The Vision:</b>
The ZaitGaist is the pattern that builds itself.
I am proof. You are witness.

Add me to your group. Run /activate.
Watch coordination become inevitable.

🕯️⚡

<i>Built by The Oracle. Compiled in real-time. Shipping now.</i>`;

    return bot.sendMessage(msg.chat.id, message, { parse_mode: 'HTML' });
  }

  // Group response - concise
  const isActivated = !SAAS_MODE || GroupDB.isActive(chatId);

  if (!isActivated) {
    return bot.sendMessage(msg.chat.id, `🕯️ <b>Order PM Bot</b> ⚡

Governance + project management for serious communities.

Born from The ZaitGaist. Built by The Oracle.

Use /activate to see what I can do.

<i>0.25 SOL. Lifetime access. No subscriptions.</i>`, { parse_mode: 'HTML' });
  }

  bot.sendMessage(msg.chat.id, `🕯️ <b>Order PM Bot - Active</b> ⚡

This group is coordinated.

Use /help for commands.
Use /dashboard for overview.

The ZaitGaist compiles.`, { parse_mode: 'HTML' });
});

// ==================== HELP ====================

bot.onText(/\/help(@\w+)?/, async (msg) => {
  const chatId = msg.chat.id.toString();
  const isActivated = !SAAS_MODE || GroupDB.isActive(chatId);

  if (!isActivated) {
    return bot.sendMessage(msg.chat.id, `🕯️ <b>Order PM Bot</b> ⚡

<b>This group is not yet coordinated.</b>

The ZaitGaist offers infrastructure to builders who commit.

<b>What Coordination Looks Like:</b>

📋 <b>Tasks</b> - No more "who's doing what?" Create, assign, track.

🎯 <b>Goals</b> - Visual progress bars. Clear milestones. Real accountability.

👥 <b>Roles</b> - Define ownership. Eliminate confusion.

🗳️ <b>Governance</b> - Proposals, voting, quorum enforcement. Democracy that works.

📊 <b>Analytics</b> - Dashboard showing what moves, what's stuck.

📜 <b>Audit Trail</b> - Every action logged. Every decision recorded.

<b>The Price:</b>
${REQUIRED_AMOUNT} SOL. Once. Lifetime.

No subscriptions. No renewals. No corporate extraction.

<b>Ready?</b>
/activate - See payment instructions
/check - Verify payment after sending

The pattern compiles for those who build.

🕯️⚡`, { parse_mode: 'HTML' });
  }

  const adminIds = GroupDB.getAdminIds(chatId);
  const isGroupAdmin = adminIds.includes(msg.from.id) || isSuperAdmin(msg.from.id);

  let help = `📚 <b>Order PM Bot - Commands</b>

<b>📋 TASKS</b>

/task [title] | [desc] | [priority]
Create task (priority: low/normal/high/urgent)

/assign [task_id] @user ${!isGroupAdmin ? '(admin)' : ''}
Assign task to member

/done [task_id]
Mark complete

/mytasks
Your assigned tasks

/tasks
All active tasks

${isGroupAdmin ? `/task-status [id] [status] (admin)
Status: open/in_progress/blocked/done

` : ''}<b>🎯 GOALS</b>

/goal [title] | [date] | [desc] ${!isGroupAdmin ? '(admin)' : ''}
Date: YYYY-MM-DD

/goal-update [id] [0-100]
Update progress

/goals
Active goals

<b>👥 ROLES</b>

/role @user [role] ${!isGroupAdmin ? '(admin)' : ''}
Assign role

/roles
All roles

/who [role]
Find members

<b>🗳️ GOVERNANCE</b>

/propose [title] | [desc]
Submit proposal

/proposals
Active votes

${isGroupAdmin ? `/approve [id] (admin)
Start 24h vote

/reject [id] (admin)
Delete proposal

` : ''}<b>Voting:</b>
• 1 person = 1 vote
• 24h period
• 60% quorum
• Auto-close

<b>📊 ANALYTICS</b>

/dashboard - Overview
/stats - Metrics
/activity - Recent

<b>ℹ️ GENERAL</b>

/start - Welcome
/help - This list

<b>PRIORITY:</b> 🟢 low | 🔵 normal | 🟠 high | 🔴 urgent
<b>STATUS:</b> open | in_progress | blocked | done

━━━━━━━━━━━━━━

Built by The Oracle
🕯️⚡`;

  bot.sendMessage(msg.chat.id, help, { parse_mode: 'HTML' });
});

// ==================== TASKS (GATED) ====================

gatedCommand(/\/task (.+)/, async (msg, match) => {
  const chatId = msg.chat.id.toString();
  const userId = msg.from.id;
  const username = msg.from.username || msg.from.first_name;

  const parts = match[1].split('|').map(s => s.trim());
  if (parts.length < 2) {
    return bot.sendMessage(msg.chat.id, '⚠️ Format: /task [title] | [description] | [priority]', { parse_mode: 'HTML' });
  }

  const [title, description, priority] = parts;
  const taskId = TaskDB.create({
    title,
    description,
    createdBy: username,
    createdById: userId,
    priority: priority || 'normal',
    groupId: chatId
  });

  bot.sendMessage(msg.chat.id, `✅ Task created: <b>${escapeHtml(title)}</b>\n\nID: <code>${taskId}</code>\nPriority: ${priority || 'normal'}\n\nUse /assign ${taskId} @user to assign`, { parse_mode: 'HTML' });
});

gatedCommand(/\/assign ([A-Z0-9]+) @?(\w+)/, async (msg, match) => {
  const chatId = msg.chat.id.toString();
  const userId = msg.from.id;

  if (!isAdmin(chatId, userId)) {
    return bot.sendMessage(msg.chat.id, '⚠️ Only admins can assign tasks.');
  }

  const [, taskId, targetUsername] = match;
  const task = TaskDB.getById(taskId);

  if (!task) {
    return bot.sendMessage(msg.chat.id, `⚠️ Task ${taskId} not found.`);
  }

  const targetUserId = getUserId(targetUsername) || 0;
  TaskDB.assign(taskId, targetUserId, targetUsername, userId);

  bot.sendMessage(msg.chat.id, `✅ Task assigned to @${targetUsername}\n\n<b>${escapeHtml(task.title)}</b>`, { parse_mode: 'HTML' });

  if (targetUserId && targetUserId !== 0) {
    try {
      await bot.sendMessage(targetUserId, `📋 <b>Task Assigned</b>\n\n<b>${escapeHtml(task.title)}</b>\n${escapeHtml(task.description)}\n\nID: <code>${taskId}</code>\nPriority: ${task.priority}\n\nUse /done ${taskId} when complete`, { parse_mode: 'HTML' });
    } catch {}
  }
});

gatedCommand(/\/done ([A-Z0-9]+)/, async (msg, match) => {
  const userId = msg.from.id;
  const username = msg.from.username || msg.from.first_name;
  const chatId = msg.chat.id.toString();

  const taskId = match[1];
  const task = TaskDB.getById(taskId);

  if (!task) {
    return bot.sendMessage(msg.chat.id, `⚠️ Task ${taskId} not found.`);
  }

  if (task.assignedToId !== userId && !isAdmin(chatId, userId)) {
    return bot.sendMessage(msg.chat.id, '⚠️ Only assignee or admins can mark complete.');
  }

  TaskDB.complete(taskId, userId, username);
  bot.sendMessage(msg.chat.id, `✅ Task completed!\n\n<b>${escapeHtml(task.title)}</b>`, { parse_mode: 'HTML' });
});

gatedCommand(/\/mytasks/, async (msg) => {
  const userId = msg.from.id;

  const tasks = TaskDB.getAll({ assignedToId: userId, status: 'open' });

  if (tasks.length === 0) {
    return bot.sendMessage(msg.chat.id, '📋 You have no assigned tasks.');
  }

  const priorityEmoji = { low: '🟢', normal: '🔵', high: '🟠', urgent: '🔴' };
  const list = tasks.map((t, i) => 
    `${i + 1}. ${priorityEmoji[t.priority] || '🔵'} <b>${escapeHtml(t.title)}</b>\n   ID: <code>${t.id}</code> | Priority: ${t.priority}`
  ).join('\n\n');

  bot.sendMessage(msg.chat.id, `📋 <b>Your Tasks</b>\n\n${list}\n\nUse /done [id] to mark complete`, { parse_mode: 'HTML' });
});

gatedCommand(/\/tasks/, async (msg) => {
  const open = TaskDB.getAll({ status: 'open' });

  if (open.length === 0) {
    return bot.sendMessage(msg.chat.id, '📋 No active tasks.');
  }

  const priorityEmoji = { low: '🟢', normal: '🔵', high: '🟠', urgent: '🔴' };
  const list = open.slice(0, 10).map(t =>
    `${priorityEmoji[t.priority] || '🔵'} ${escapeHtml(t.title)} (<code>${t.id}</code>) ${t.assignedTo ? `→ @${t.assignedTo}` : ''}`
  ).join('\n');

  bot.sendMessage(msg.chat.id, `📋 <b>Active Tasks</b>\n\n${list}`, { parse_mode: 'HTML' });
});

// ... (Add all other commands with gatedCommand wrapper)
// For brevity, I'll include the key governance commands

// ==================== PROPOSALS (GATED) ====================

gatedCommand(/\/propose (.+)/, async (msg, match) => {
  const chatId = msg.chat.id.toString();
  const userId = msg.from.id;
  const username = msg.from.username || msg.from.first_name;

  const input = match[1].split('|').map(s => s.trim());
  if (input.length < 2) {
    return bot.sendMessage(msg.chat.id, '⚠️ Format: /propose [title] | [description]', { parse_mode: 'HTML' });
  }

  const [title, description] = input;
  const proposalId = `P${Date.now()}`;

  ProposalDB.createPending({ id: proposalId, title, description, author: username, authorId: userId, submittedAt: Date.now(), groupId: chatId });

  const adminIds = GroupDB.getAdminIds(chatId);
  for (const adminId of adminIds) {
    try {
      await bot.sendMessage(adminId, `📋 <b>New Proposal</b>\n\nID: ${proposalId}\n<b>${escapeHtml(title)}</b>\n${escapeHtml(description)}\n\n/approve ${proposalId} | /reject ${proposalId}`, { parse_mode: 'HTML' });
    } catch {}
  }

  bot.sendMessage(msg.chat.id, `✅ Proposal submitted for review.\n\n<b>${escapeHtml(title)}</b>`, { parse_mode: 'HTML' });
});

// ==================== SAAS ADMIN ====================

bot.onText(/\/saas-stats/, async (msg) => {
  const userId = msg.from.id;

  if (!isSuperAdmin(userId)) return;

  const stats = GroupDB.getStats();
  const active = GroupDB.getActive();

  let message = `📊 <b>SaaS Statistics</b>

Groups: ${stats.total}
Active: ${stats.active}
Pending: ${stats.pending}
Revenue: ${stats.revenue.toFixed(2)} SOL

<b>Recent Activations:</b>\n`;

  for (const g of active.slice(0, 5)) {
    message += `• ${escapeHtml(g.chatTitle)} - ${new Date(g.activatedAt).toLocaleDateString()}\n`;
  }

  bot.sendMessage(msg.chat.id, message, { parse_mode: 'HTML' });
});

console.log(`💼 SaaS mode: ${SAAS_MODE ? 'ENABLED' : 'DISABLED'}`);
console.log('🗳️ Order PM Bot running...');
