import TelegramBot from 'node-telegram-bot-api';
import dotenv from 'dotenv';
import { ProposalDB, TaskDB, GoalDB, RoleDB, ActivityDB } from './pm-db.js';

dotenv.config();

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const GROUP_ID = process.env.GROUP_CHAT_ID;
const ADMIN_IDS = (process.env.ADMIN_IDS || '').split(',').map(id => parseInt(id.trim()));
const VOTING_PERIOD_MS = 24 * 60 * 60 * 1000;
const QUORUM_PERCENT = 60;

const bot = new TelegramBot(TOKEN, { polling: true });

// User cache (username -> userId mapping from group messages)
const userCache = new Map();

// Escape Markdown v2 special characters
function escapeMarkdown(text) {
  if (!text) return '';
  return text.toString().replace(/([_*\[\]()~`>#+\-=|{}.!\\])/g, '\\$1');
}

console.log('🚀 Order PM Bot starting...');
bot.getMe().then(info => console.log('✅ Authenticated as:', info.username));

function isAdmin(userId) {
  return ADMIN_IDS.includes(userId);
}

async function getMemberCount() {
  try {
    return await bot.getChatMemberCount(GROUP_ID);
  } catch {
    return 100;
  }
}

function getUserId(username) {
  // Remove @ if present
  const cleanUsername = username.replace(/^@/, '');
  return userCache.get(cleanUsername) || null;
}

// Cache user IDs from messages
bot.on('message', (msg) => {
  if (msg.from.username) {
    userCache.set(msg.from.username, msg.from.id);
  }
});

// ==================== HELP ====================

bot.onText(/\/help/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;

  const help = `📚 **Order PM Bot Commands**

**📋 Tasks**
/task [title] | [description] | [priority]
/assign [task_id] @username
/done [task_id]
/mytasks - your assigned tasks
/tasks - all active tasks

**🎯 Goals**
/goal [title] | [target_date] | [description]
/goal-update [goal_id] [progress 0-100]
/goals - active goals

**👥 Roles**
/role @username [role_name]
/roles - all roles
/who [role_name] - users with role

**📊 Overview**
/dashboard - full overview
/stats - statistics
/activity - recent activity

**🗳️ Governance**
/propose [title] | [description]
${isAdmin(userId) ? '/approve [proposal_id]\n/reject [proposal_id]' : ''}
/proposals - active proposals

**Priority levels:** low, normal, high, urgent
**Task statuses:** open, in_progress, blocked, done`;

  bot.sendMessage(chatId, help, { parse_mode: 'Markdown' });
});

// ==================== TASKS ====================

bot.onText(/\/task (.+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const username = msg.from.username || msg.from.first_name;

  if (chatId.toString() !== GROUP_ID) return;

  const parts = match[1].split('|').map(s => s.trim());
  if (parts.length < 2) {
    return bot.sendMessage(chatId, '⚠️ Format: /task [title] | [description] | [priority: low/normal/high/urgent]', { parse_mode: 'Markdown' });
  }

  const [title, description, priority] = parts;
  const taskId = TaskDB.create({ 
    title, 
    description, 
    createdBy: username, 
    createdById: userId, 
    priority: priority || 'normal' 
  });

  bot.sendMessage(chatId, `✅ Task created: <b>${escapeMarkdown(title)}</b>\n\nID: <code>${taskId}</code>\nPriority: ${priority || 'normal'}\n\nUse /assign ${taskId} @user to assign`, { parse_mode: 'HTML' });
});

bot.onText(/\/assign ([A-Z0-9]+) @?(\w+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;

  if (chatId.toString() !== GROUP_ID) return;
  if (!isAdmin(userId)) {
    return bot.sendMessage(chatId, '⚠️ Only admins can assign tasks.');
  }

  const [, taskId, targetUsername] = match;
  const task = TaskDB.getById(taskId);

  if (!task) {
    return bot.sendMessage(chatId, `⚠️ Task ${taskId} not found.`);
  }

  const targetUserId = getUserId(targetUsername) || 0;
  TaskDB.assign(taskId, targetUserId, targetUsername, userId);

  bot.sendMessage(chatId, `✅ Task assigned to @${targetUsername}\n\n**${task.title}**`, { parse_mode: 'Markdown' });

  // Try to DM the assignee
  if (targetUserId && targetUserId !== 0) {
    try {
      await bot.sendMessage(targetUserId, `📋 **Task Assigned to You**\n\n**${task.title}**\n${task.description}\n\nID: \`${taskId}\`\nPriority: ${task.priority}\n\nUse /done ${taskId} to mark complete`, { parse_mode: 'Markdown' });
    } catch (err) {
      console.log(`Could not DM @${targetUsername}:`, err.message);
    }
  }
});

bot.onText(/\/done ([A-Z0-9]+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const username = msg.from.username || msg.from.first_name;

  const taskId = match[1];
  const task = TaskDB.getById(taskId);

  if (!task) {
    return bot.sendMessage(chatId, `⚠️ Task ${taskId} not found.`);
  }

  // Only assigned person or admins can mark done
  if (task.assignedToId !== userId && !isAdmin(userId)) {
    return bot.sendMessage(chatId, '⚠️ Only the assignee or admins can mark this task complete.');
  }

  TaskDB.complete(taskId, userId, username);
  bot.sendMessage(chatId, `✅ Task completed!\n\n**${task.title}**`, { parse_mode: 'Markdown' });
});

bot.onText(/\/mytasks/, async (msg) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;

  const tasks = TaskDB.getAll({ assignedToId: userId, status: 'open' });

  if (tasks.length === 0) {
    return bot.sendMessage(chatId, '📋 You have no assigned tasks.');
  }

  const list = tasks.map((t, i) => {
    const priorityEmoji = { low: '🟢', normal: '🔵', high: '🟠', urgent: '🔴' }[t.priority] || '🔵';
    return `${i + 1}. ${priorityEmoji} **${t.title}**\n   ID: \`${t.id}\` | Priority: ${t.priority}`;
  }).join('\n\n');

  bot.sendMessage(chatId, `📋 **Your Tasks**\n\n${list}\n\nUse /done [id] to mark complete`, { parse_mode: 'Markdown' });
});

bot.onText(/\/tasks/, async (msg) => {
  const chatId = msg.chat.id;

  const open = TaskDB.getAll({ status: 'open' });
  const inProgress = TaskDB.getAll({ status: 'in_progress' });

  if (open.length === 0 && inProgress.length === 0) {
    return bot.sendMessage(chatId, '📋 No active tasks.');
  }

  let message = '📋 **Active Tasks**\n\n';

  if (open.length > 0) {
    message += '**Open:**\n';
    message += open.slice(0, 10).map(t => {
      const priorityEmoji = { low: '🟢', normal: '🔵', high: '🟠', urgent: '🔴' }[t.priority] || '🔵';
      return `${priorityEmoji} ${t.title} (\`${t.id}\`) ${t.assignedTo ? `→ @${t.assignedTo}` : ''}`;
    }).join('\n');
  }

  if (inProgress.length > 0) {
    message += '\n\n**In Progress:**\n';
    message += inProgress.slice(0, 5).map(t => `• ${t.title} (\`${t.id}\`) → @${t.assignedTo}`).join('\n');
  }

  bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
});

bot.onText(/\/task-status ([A-Z0-9]+) (open|in_progress|blocked|done)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const username = msg.from.username || msg.from.first_name;

  if (!isAdmin(userId)) {
    return bot.sendMessage(chatId, '⚠️ Only admins can change task status.');
  }

  const [, taskId, status] = match;
  const task = TaskDB.getById(taskId);

  if (!task) {
    return bot.sendMessage(chatId, `⚠️ Task ${taskId} not found.`);
  }

  TaskDB.updateStatus(taskId, status, userId, username);
  bot.sendMessage(chatId, `✅ Task status updated: **${task.title}** → ${status}`, { parse_mode: 'Markdown' });
});

// ==================== GOALS ====================

bot.onText(/\/goal (.+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const username = msg.from.username || msg.from.first_name;

  if (chatId.toString() !== GROUP_ID || !isAdmin(userId)) {
    return bot.sendMessage(chatId, '⚠️ Only admins can create goals.');
  }

  const parts = match[1].split('|').map(s => s.trim());
  if (parts.length < 2) {
    return bot.sendMessage(chatId, '⚠️ Format: /goal [title] | [target_date YYYY-MM-DD] | [description]', { parse_mode: 'Markdown' });
  }

  const [title, targetDateStr, description] = parts;
  const targetDate = targetDateStr ? new Date(targetDateStr).getTime() : null;

  const goalId = GoalDB.create({ title, description, targetDate, createdBy: username, createdById: userId });

  bot.sendMessage(chatId, `🎯 Goal set: **${title}**\n\nID: \`${goalId}\`\nTarget: ${targetDateStr || 'TBD'}`, { parse_mode: 'Markdown' });
});

bot.onText(/\/goal-update ([A-Z0-9]+) (\d+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const username = msg.from.username || msg.from.first_name;

  const [, goalId, progress] = match;
  const progressNum = parseInt(progress);

  if (progressNum < 0 || progressNum > 100) {
    return bot.sendMessage(chatId, '⚠️ Progress must be 0-100');
  }

  const goal = GoalDB.getById(goalId);
  if (!goal) {
    return bot.sendMessage(chatId, `⚠️ Goal ${goalId} not found.`);
  }

  GoalDB.updateProgress(goalId, progressNum, userId, username);

  const bar = '█'.repeat(Math.floor(progressNum / 10)) + '░'.repeat(10 - Math.floor(progressNum / 10));
  const status = progressNum >= 100 ? '✅ COMPLETE' : `${progressNum}%`;

  bot.sendMessage(chatId, `🎯 **${goal.title}**\n\n${bar} ${status}`, { parse_mode: 'Markdown' });
});

bot.onText(/\/goals/, async (msg) => {
  const chatId = msg.chat.id;

  const goals = GoalDB.getActive();

  if (goals.length === 0) {
    return bot.sendMessage(chatId, '🎯 No active goals.');
  }

  const list = goals.map(g => {
    const bar = '█'.repeat(Math.floor(g.progress / 10)) + '░'.repeat(10 - Math.floor(g.progress / 10));
    const target = g.targetDate ? `Target: ${new Date(g.targetDate).toLocaleDateString()}` : 'No deadline';
    return `**${g.title}**\n${bar} ${g.progress}%\n${target}\nID: \`${g.id}\``;
  }).join('\n\n');

  bot.sendMessage(chatId, `🎯 **Active Goals**\n\n${list}`, { parse_mode: 'Markdown' });
});

// ==================== ROLES ====================

bot.onText(/\/role @?(\w+) (.+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;

  if (chatId.toString() !== GROUP_ID || !isAdmin(userId)) {
    return bot.sendMessage(chatId, '⚠️ Only admins can assign roles.');
  }

  const [, targetUsername, role] = match;
  const targetUserId = getUserId(targetUsername) || 0;

  RoleDB.assign(targetUserId, targetUsername, role, userId);

  bot.sendMessage(chatId, `✅ @${targetUsername} → **${role}**`, { parse_mode: 'Markdown' });
});

bot.onText(/\/roles/, async (msg) => {
  const chatId = msg.chat.id;

  const roles = RoleDB.getAll();

  if (roles.length === 0) {
    return bot.sendMessage(chatId, '👥 No roles assigned.');
  }

  const grouped = {};
  for (const r of roles) {
    if (!grouped[r.role]) grouped[r.role] = [];
    grouped[r.role].push(r.username);
  }

  const list = Object.entries(grouped).map(([role, users]) => {
    return `**${role}**\n${users.map(u => `• @${u}`).join('\n')}`;
  }).join('\n\n');

  bot.sendMessage(chatId, `👥 **Roles**\n\n${list}`, { parse_mode: 'Markdown' });
});

bot.onText(/\/who (.+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const role = match[1].trim();

  const users = RoleDB.getByRole(role);

  if (users.length === 0) {
    return bot.sendMessage(chatId, `👥 No one assigned to **${role}**`, { parse_mode: 'Markdown' });
  }

  const list = users.map(u => `• @${u.username}`).join('\n');
  bot.sendMessage(chatId, `👥 **${role}**\n\n${list}`, { parse_mode: 'Markdown' });
});

// ==================== DASHBOARD & STATS ====================

bot.onText(/\/dashboard/, async (msg) => {
  const chatId = msg.chat.id;

  const taskStats = TaskDB.getStats();
  const goalStats = GoalDB.getStats();
  const activeGoals = GoalDB.getActive().slice(0, 3);
  const openTasks = TaskDB.getAll({ status: 'open' }).slice(0, 5);

  const taskBar = '█'.repeat(Math.floor(taskStats.completion / 10)) + '░'.repeat(10 - Math.floor(taskStats.completion / 10));
  const goalBar = '█'.repeat(Math.floor(goalStats.avgProgress / 10)) + '░'.repeat(10 - Math.floor(goalStats.avgProgress / 10));

  let message = '📊 **Order Dashboard**\n\n';

  message += '**Tasks**\n';
  message += `${taskBar} ${taskStats.completion}% complete\n`;
  message += `Open: ${taskStats.open} | In Progress: ${taskStats.inProgress} | Done: ${taskStats.done}\n\n`;

  message += '**Goals**\n';
  message += `${goalBar} ${goalStats.avgProgress}% avg progress\n`;
  message += `Active: ${goalStats.active} | Completed: ${goalStats.completed}\n\n`;

  if (activeGoals.length > 0) {
    message += '**Top Goals**\n';
    message += activeGoals.map(g => `• ${g.title} (${g.progress}%)`).join('\n');
    message += '\n\n';
  }

  if (openTasks.length > 0) {
    message += '**Recent Tasks**\n';
    message += openTasks.map(t => `• ${t.title} ${t.assignedTo ? `→ @${t.assignedTo}` : ''}`).join('\n');
  }

  bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
});

bot.onText(/\/stats/, async (msg) => {
  const chatId = msg.chat.id;

  const taskStats = TaskDB.getStats();
  const goalStats = GoalDB.getStats();

  let message = '📈 **Statistics**\n\n';
  
  message += '**Tasks**\n';
  message += `Total: ${taskStats.total}\n`;
  message += `Open: ${taskStats.open}\n`;
  message += `In Progress: ${taskStats.inProgress}\n`;
  message += `Done: ${taskStats.done}\n`;
  message += `Completion: ${taskStats.completion}%\n\n`;

  message += '**Goals**\n';
  message += `Total: ${goalStats.total}\n`;
  message += `Active: ${goalStats.active}\n`;
  message += `Completed: ${goalStats.completed}\n`;
  message += `Avg Progress: ${goalStats.avgProgress}%\n`;

  bot.sendMessage(chatId, message, { parse_mode: 'Markdown' });
});

bot.onText(/\/activity/, async (msg) => {
  const chatId = msg.chat.id;
  const activity = ActivityDB.getRecent(15);

  if (activity.length === 0) {
    return bot.sendMessage(chatId, '📜 No recent activity.');
  }

  const list = activity.slice(0, 10).map(a => {
    const time = new Date(a.timestamp).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
    const typeEmoji = {
      task_created: '📋',
      task_assigned: '👤',
      task_completed: '✅',
      goal_created: '🎯',
      goal_progress_updated: '📈',
      goal_completed: '✅',
      role_assigned: '👥',
      proposal_created: '📝',
      proposal_approved: '✅',
      proposal_closed: '🗳️',
    }[a.type] || '•';
    return `${typeEmoji} ${time} - @${a.username} - ${a.type.replace(/_/g, ' ')}`;
  }).join('\n');

  bot.sendMessage(chatId, `📜 **Recent Activity**\n\n${list}`, { parse_mode: 'Markdown' });
});

// ==================== PROPOSALS (Governance) ====================

bot.onText(/\/propose (.+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const username = msg.from.username || msg.from.first_name;

  if (chatId.toString() !== GROUP_ID) return;

  const input = match[1].split('|').map(s => s.trim());
  if (input.length < 2) {
    return bot.sendMessage(chatId, '⚠️ Format: /propose [title] | [description]', { parse_mode: 'Markdown' });
  }

  const [title, description] = input;
  const proposalId = `P${Date.now()}`;

  ProposalDB.createPending({ id: proposalId, title, description, author: username, authorId: userId, submittedAt: Date.now() });

  // Notify admins
  for (const adminId of ADMIN_IDS) {
    try {
      await bot.sendMessage(adminId, `📋 **New Proposal**\n\nID: ${proposalId}\n**${title}**\n${description}\n\n/approve ${proposalId} | /reject ${proposalId}`, { parse_mode: 'Markdown' });
    } catch (err) {
      console.log(`Could not notify admin ${adminId}:`, err.message);
    }
  }

  bot.sendMessage(chatId, `✅ Proposal submitted for review.\n\n**${title}**`, { parse_mode: 'Markdown' });
});

bot.onText(/\/approve ([A-Z0-9]+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;

  if (!isAdmin(userId)) {
    return bot.sendMessage(chatId, '⚠️ Only admins can approve proposals.');
  }

  const proposalId = match[1];
  const proposal = ProposalDB.getById(proposalId);

  if (!proposal || proposal.status !== 'pending') {
    return bot.sendMessage(chatId, `⚠️ Proposal ${proposalId} not found or already processed.`);
  }

  ProposalDB.approveProposal(proposalId, userId, Date.now() + VOTING_PERIOD_MS);

  const message = `🗳️ **NEW PROPOSAL**\n\n**${proposal.title}**\n\n${proposal.description}\n\n**Author:** @${proposal.author}\n**Period:** 24h\n**Quorum:** 60%\n\nVote below 👇`;

  const opts = {
    parse_mode: 'Markdown',
    reply_markup: {
      inline_keyboard: [[
        { text: '✅ For', callback_data: `vote_${proposalId}_for` },
        { text: '❌ Against', callback_data: `vote_${proposalId}_against` },
        { text: '🟡 Abstain', callback_data: `vote_${proposalId}_abstain` },
      ]],
    },
  };

  const sent = await bot.sendMessage(GROUP_ID, message, opts);
  ProposalDB.setMessageId(proposalId, sent.message_id);

  bot.sendMessage(chatId, `✅ Proposal approved and posted to the group.`);
});

bot.onText(/\/reject ([A-Z0-9]+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;

  if (!isAdmin(userId)) {
    return bot.sendMessage(chatId, '⚠️ Only admins can reject proposals.');
  }

  const proposalId = match[1];
  const proposal = ProposalDB.getById(proposalId);

  if (!proposal || proposal.status !== 'pending') {
    return bot.sendMessage(chatId, `⚠️ Proposal ${proposalId} not found or already processed.`);
  }

  ProposalDB.deletePending(proposalId);
  bot.sendMessage(chatId, `❌ Proposal rejected and deleted.`);
});

bot.onText(/\/proposals/, async (msg) => {
  const chatId = msg.chat.id;

  const active = ProposalDB.getActive();

  if (active.length === 0) {
    return bot.sendMessage(chatId, '🗳️ No active proposals.');
  }

  const list = active.map(p => {
    const timeLeft = Math.max(0, p.expiresAt - Date.now());
    const hoursLeft = Math.floor(timeLeft / (1000 * 60 * 60));
    const votes = ProposalDB.getVotes(p.id);
    const totalVotes = votes.for.length + votes.against.length + votes.abstain.length;
    return `**${p.title}**\nID: \`${p.id}\`\nVotes: ${totalVotes} | Time: ${hoursLeft}h left`;
  }).join('\n\n');

  bot.sendMessage(chatId, `🗳️ **Active Proposals**\n\n${list}`, { parse_mode: 'Markdown' });
});

bot.on('callback_query', async (query) => {
  const userId = query.from.id;
  const data = query.data;

  if (!data.startsWith('vote_')) return;

  const [, proposalId, vote] = data.split('_');
  const proposal = ProposalDB.getById(proposalId);

  if (!proposal || proposal.status !== 'active') {
    return bot.answerCallbackQuery(query.id, { text: '⚠️ Voting closed.' });
  }

  if (ProposalDB.hasVoted(proposalId, userId)) {
    return bot.answerCallbackQuery(query.id, { text: '⚠️ Already voted.' });
  }

  ProposalDB.vote(proposalId, userId, vote);

  const votes = ProposalDB.getVotes(proposalId);
  const forCount = votes.for.length;
  const againstCount = votes.against.length;
  const abstainCount = votes.abstain.length;

  const message = `🗳️ **PROPOSAL**\n\n**${proposal.title}**\n\n${proposal.description}\n\n**Votes:**\n✅ For: ${forCount}\n❌ Against: ${againstCount}\n🟡 Abstain: ${abstainCount}`;

  const opts = {
    parse_mode: 'Markdown',
    reply_markup: {
      inline_keyboard: [[
        { text: `✅ For (${forCount})`, callback_data: `vote_${proposalId}_for` },
        { text: `❌ Against (${againstCount})`, callback_data: `vote_${proposalId}_against` },
        { text: `🟡 Abstain (${abstainCount})`, callback_data: `vote_${proposalId}_abstain` },
      ]],
    },
  };

  try {
    await bot.editMessageText(message, { chat_id: GROUP_ID, message_id: proposal.messageId, ...opts });
  } catch (err) {
    console.log('Could not update message:', err.message);
  }

  bot.answerCallbackQuery(query.id, { text: `✅ Vote: ${vote}` });
});

// ==================== AUTO-CLOSE PROPOSALS ====================

setInterval(async () => {
  const proposals = ProposalDB.getActive();
  const memberCount = await getMemberCount();
  const quorumRequired = Math.ceil(memberCount * (QUORUM_PERCENT / 100));

  for (const proposal of proposals) {
    if (Date.now() < proposal.expiresAt) continue;

    const votes = ProposalDB.getVotes(proposal.id);
    const forCount = votes.for.length;
    const againstCount = votes.against.length;
    const abstainCount = votes.abstain.length;
    const totalVotes = forCount + againstCount + abstainCount;

    const quorumMet = totalVotes >= quorumRequired;
    const passed = quorumMet && forCount > againstCount;

    ProposalDB.closeProposal(proposal.id, { 
      passed, 
      quorumMet, 
      quorumRequired, 
      totalVotes, 
      forCount, 
      againstCount, 
      abstainCount, 
      closedAt: Date.now() 
    });

    const result = `🗳️ **VOTING CLOSED**\n\n**${proposal.title}**\n\nResult: ${passed ? '✅ PASSED' : '❌ FAILED'}\nQuorum: ${quorumMet ? 'Met' : `Not met (${totalVotes}/${quorumRequired})`}\n\n✅ For: ${forCount}\n❌ Against: ${againstCount}\n🟡 Abstain: ${abstainCount}`;

    await bot.sendMessage(GROUP_ID, result, { parse_mode: 'Markdown' });

    // Remove vote buttons
    try {
      await bot.editMessageReplyMarkup({ inline_keyboard: [] }, { chat_id: GROUP_ID, message_id: proposal.messageId });
    } catch (err) {
      console.log('Could not remove buttons:', err.message);
    }
  }
}, 60000); // Check every minute

console.log('🗳️ Order PM Bot running...');
console.log(`📊 Group: ${GROUP_ID}`);
console.log(`👥 Admins: ${ADMIN_IDS.join(', ')}`);
