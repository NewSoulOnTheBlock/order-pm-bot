import TelegramBot from 'node-telegram-bot-api';
import dotenv from 'dotenv';
import { GroupDB } from './group-db.js';
import { verifyPayment, PAYMENT_WALLET, REQUIRED_AMOUNT } from './payment-verifier.js';

dotenv.config();

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const SUPER_ADMIN_IDS = (process.env.SUPER_ADMIN_IDS || '6742802215').split(',').map(id => parseInt(id.trim()));

const bot = new TelegramBot(TOKEN, { polling: true });

console.log('🚀 Order PM Bot (SaaS Mode) starting...');
console.log(`💰 Payment wallet: ${PAYMENT_WALLET}`);
console.log(`💵 Activation fee: ${REQUIRED_AMOUNT} SOL`);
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

// Middleware: Check if group is activated
async function checkActivation(msg, next) {
  const chatId = msg.chat.id.toString();
  const chatType = msg.chat.type;

  // DMs always work for activation commands
  if (chatType === 'private') {
    return next();
  }

  // Check if group is activated
  if (!GroupDB.isActive(chatId)) {
    // Register if not exists
    const group = GroupDB.get(chatId);
    if (!group) {
      GroupDB.register(chatId, msg.chat.title, msg.from.id, msg.from.username || msg.from.first_name);
    }

    // Only respond to /activate and /check for non-activated groups
    if (msg.text && (msg.text.startsWith('/activate') || msg.text.startsWith('/check'))) {
      return next();
    }

    // Silently ignore other commands
    return;
  }

  // Group is activated, proceed
  return next();
}

// ==================== ACTIVATION COMMANDS ====================

bot.onText(/\/activate/, async (msg) => {
  const chatId = msg.chat.id.toString();
  const userId = msg.from.id;
  const username = msg.from.username || msg.from.first_name;
  const chatType = msg.chat.type;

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
  const message = `💰 <b>Activate Order PM Bot</b>

To unlock all features, send <b>${REQUIRED_AMOUNT} SOL</b> to:

<code>${PAYMENT_WALLET}</code>

<b>Important:</b> Include this group ID in the memo:
<code>${chatId}</code>

<b>Features you'll unlock:</b>
📋 Task management & assignment
🎯 Goal tracking with progress bars
👥 Role management
🗳️ Governance voting system
📊 Analytics & dashboards
📜 Activity logging

Once paid, use /check to verify payment.

<i>Note: Payment is one-time, lifetime access.</i>`;

  bot.sendMessage(msg.chat.id, message, { parse_mode: 'HTML' });
});

bot.onText(/\/check/, async (msg) => {
  const chatId = msg.chat.id.toString();
  const userId = msg.from.id;

  // Check if already activated
  if (GroupDB.isActive(chatId)) {
    const group = GroupDB.get(chatId);
    return bot.sendMessage(msg.chat.id, `✅ Group is activated!\n\nPaid: ${group.paidAmount} SOL\nTx: <code>${group.paymentTx}</code>\nActivated: ${new Date(group.activatedAt).toLocaleDateString()}`, { parse_mode: 'HTML' });
  }

  // Check blockchain for payment
  bot.sendMessage(msg.chat.id, '🔍 Checking blockchain for payment...');

  const group = GroupDB.get(chatId);
  const sinceTimestamp = group ? group.createdAt : Date.now() - (7 * 24 * 60 * 60 * 1000); // Last 7 days

  const result = await verifyPayment(chatId, sinceTimestamp);

  GroupDB.logPaymentCheck(chatId, result.tx || null);

  if (result.paid) {
    // Activate group
    GroupDB.activate(chatId, result);

    bot.sendMessage(msg.chat.id, `✅ <b>Payment Verified!</b>

Amount: ${result.amount} SOL
Tx: <code>${result.tx}</code>
From: <code>${result.wallet}</code>

🎉 <b>Group Activated!</b>

You now have lifetime access to all features.
Use /help to see available commands.`, { parse_mode: 'HTML' });
  } else {
    bot.sendMessage(msg.chat.id, `⚠️ <b>No payment found</b>

Make sure you:
1. Sent at least ${REQUIRED_AMOUNT} SOL
2. Included group ID in memo: <code>${chatId}</code>
3. Waited for transaction confirmation (~30 seconds)

${result.error ? `Error: ${result.error}` : ''}

Use /activate to see payment instructions.`, { parse_mode: 'HTML' });
  }
});

// ==================== SUPER ADMIN COMMANDS ====================

bot.onText(/\/saas-stats/, async (msg) => {
  const userId = msg.from.id;

  if (!isSuperAdmin(userId)) return;

  const stats = GroupDB.getStats();
  const active = GroupDB.getActive();
  const pending = GroupDB.getPending();

  let message = `📊 <b>SaaS Statistics</b>

<b>Groups:</b>
Total: ${stats.total}
Active: ${stats.active}
Pending: ${stats.pending}

<b>Revenue:</b>
Total: ${stats.revenue.toFixed(2)} SOL
Per Group: ${REQUIRED_AMOUNT} SOL

<b>Active Groups:</b>\n`;

  for (const g of active.slice(0, 10)) {
    message += `• ${escapeHtml(g.chatTitle)} (${g.chatId}) - ${new Date(g.activatedAt).toLocaleDateString()}\n`;
  }

  if (pending.length > 0) {
    message += `\n<b>Pending (${pending.length}):</b>\n`;
    for (const g of pending.slice(0, 5)) {
      message += `• ${escapeHtml(g.chatTitle)} (${g.chatId})\n`;
    }
  }

  bot.sendMessage(msg.chat.id, message, { parse_mode: 'HTML' });
});

bot.onText(/\/activate-group (.+)/, async (msg, match) => {
  const userId = msg.from.id;

  if (!isSuperAdmin(userId)) return;

  const targetChatId = match[1].trim();
  const group = GroupDB.get(targetChatId);

  if (!group) {
    return bot.sendMessage(msg.chat.id, `⚠️ Group ${targetChatId} not found.`);
  }

  if (GroupDB.isActive(targetChatId)) {
    return bot.sendMessage(msg.chat.id, `✅ Group already activated.`);
  }

  // Manual activation (no payment required)
  GroupDB.activate(targetChatId, {
    amount: 0,
    tx: 'MANUAL_ACTIVATION',
    wallet: 'admin',
    timestamp: Date.now(),
  });

  bot.sendMessage(msg.chat.id, `✅ Group <code>${targetChatId}</code> activated manually.`, { parse_mode: 'HTML' });

  // Notify the group
  try {
    bot.sendMessage(targetChatId, `🎉 <b>Group Activated!</b>\n\nYour group has been activated by admin.\nUse /help to see available commands.`, { parse_mode: 'HTML' });
  } catch {}
});

// ==================== HELP (always available) ====================

bot.onText(/\/help/, async (msg) => {
  const chatId = msg.chat.id.toString();
  const isActivated = GroupDB.isActive(chatId);

  if (!isActivated) {
    return bot.sendMessage(msg.chat.id, `📚 <b>Order PM Bot</b>

This group is not activated yet.

Use /activate to see activation instructions.
Use /check to verify payment.

<b>What you get:</b>
📋 Task management
🎯 Goal tracking
👥 Role assignments
🗳️ Governance voting
📊 Analytics

<b>Cost:</b> ${REQUIRED_AMOUNT} SOL (one-time, lifetime)`, { parse_mode: 'HTML' });
  }

  const help = `📚 <b>Order PM Bot - Commands</b>

<b>📋 Tasks</b>
/task [title] | [description] | [priority]
/assign [task_id] @username
/done [task_id]
/mytasks - your assigned tasks
/tasks - all active tasks

<b>🎯 Goals</b>
/goal [title] | [target_date] | [description]
/goal-update [goal_id] [progress 0-100]
/goals - active goals

<b>👥 Roles</b>
/role @username [role_name]
/roles - all roles
/who [role_name] - users with role

<b>📊 Overview</b>
/dashboard - full overview
/stats - statistics
/activity - recent activity

<b>🗳️ Governance</b>
/propose [title] | [description]
/proposals - active proposals

<b>Priority:</b> low, normal, high, urgent
<b>Status:</b> open, in_progress, blocked, done`;

  bot.sendMessage(msg.chat.id, help, { parse_mode: 'HTML' });
});

// ==================== FORWARD TO MAIN BOT ====================

// Import main bot logic
import('./order-pm-bot.js').then(mainBot => {
  console.log('✅ Main bot logic loaded');
  
  // Intercept all commands and check activation
  bot.on('message', async (msg) => {
    await checkActivation(msg, () => {
      // Group is activated, forward to main bot
      // (Main bot is already running and handling messages)
    });
  });
});

console.log('💼 SaaS mode enabled');
console.log(`💳 ${REQUIRED_AMOUNT} SOL per group activation`);
