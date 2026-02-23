import TelegramBot from 'node-telegram-bot-api';
import dotenv from 'dotenv';
import { ProposalDB } from './db.js';

dotenv.config();

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const GROUP_ID = process.env.GROUP_CHAT_ID;
const ADMIN_IDS = (process.env.ADMIN_IDS || '').split(',').map(id => parseInt(id.trim()));

const VOTING_PERIOD_MS = 24 * 60 * 60 * 1000; // 24 hours
const QUORUM_PERCENT = 60; // 60% required

console.log('🔧 [STARTUP] TOKEN loaded:', TOKEN ? `${TOKEN.substring(0, 15)}...` : '❌ MISSING');
console.log('🔧 [STARTUP] GROUP_ID:', GROUP_ID);
console.log('🔧 [STARTUP] ADMIN_IDS:', ADMIN_IDS);

const bot = new TelegramBot(TOKEN, { polling: true });

bot.on('polling_error', (error) => {
  console.error('❌ [POLLING ERROR]', error.message);
});

console.log('🔧 [STARTUP] Bot instance created, polling started...');

// Test bot connection
bot.getMe().then(info => {
  console.log('✅ [CONNECTED] Bot authenticated as:', info.username);
}).catch(err => {
  console.error('❌ [CONNECTION FAILED]', err.message);
});

// DEBUG: Log all incoming messages
bot.on('message', (msg) => {
  console.log('📨 [DEBUG] Message received:');
  console.log('  Chat ID:', msg.chat.id);
  console.log('  Chat Type:', msg.chat.type);
  console.log('  From:', msg.from.username || msg.from.first_name, `(${msg.from.id})`);
  console.log('  Text:', msg.text);
  console.log('  Expected GROUP_ID:', GROUP_ID);
  console.log('  Match:', msg.chat.id.toString() === GROUP_ID ? '✅ YES' : '❌ NO');
});

// Helper: check if user is admin
function isAdmin(userId) {
  return ADMIN_IDS.includes(userId);
}

// Helper: get member count
async function getMemberCount() {
  try {
    const count = await bot.getChatMemberCount(GROUP_ID);
    return count;
  } catch {
    return 100; // fallback estimate
  }
}

// Command: /propose
bot.onText(/\/propose (.+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;
  const username = msg.from.username || msg.from.first_name;

  if (chatId.toString() !== GROUP_ID) {
    return bot.sendMessage(chatId, '⚠️ Proposals can only be submitted in The Order.');
  }

  const input = match[1].split('|').map(s => s.trim());
  if (input.length < 2) {
    return bot.sendMessage(
      chatId,
      '⚠️ Format: /propose [title] | [description]\\n\\nExample:\\n/propose Add new moderator | Promote @user to moderator role'
    );
  }

  const [title, description] = input;
  const proposalId = `P${Date.now()}`;

  ProposalDB.createPending({
    id: proposalId,
    title,
    description,
    author: username,
    authorId: userId,
    submittedAt: Date.now(),
  });

  // Notify admins
  for (const adminId of ADMIN_IDS) {
    try {
      await bot.sendMessage(
        adminId,
        `📋 **New Proposal Pending Approval**\\n\\n` +
          `**ID:** ${proposalId}\\n` +
          `**Title:** ${title}\\n` +
          `**Description:** ${description}\\n` +
          `**Author:** @${username}\\n\\n` +
          `Use /approve ${proposalId} to approve\\n` +
          `Use /reject ${proposalId} to reject`,
        { parse_mode: 'Markdown' }
      );
    } catch (e) {
      console.error(`Failed to notify admin ${adminId}:`, e.message);
    }
  }

  bot.sendMessage(
    chatId,
    `✅ Proposal submitted for admin review.\\n\\n**${title}**\\n\\nYou'll be notified once it's approved.`
  );
});

// Command: /approve [id]
bot.onText(/\/approve ([A-Z0-9]+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;

  if (!isAdmin(userId)) {
    return bot.sendMessage(chatId, '⚠️ Admin-only command.');
  }

  const proposalId = match[1];
  const proposal = ProposalDB.getById(proposalId);

  if (!proposal || proposal.status !== 'pending') {
    return bot.sendMessage(chatId, `⚠️ Proposal ${proposalId} not found.`);
  }

  // Approve and activate
  const expiresAt = Date.now() + VOTING_PERIOD_MS;
  ProposalDB.approveProposal(proposalId, userId, expiresAt);

  // Post to group
  const message =
    `🗳️ **NEW PROPOSAL**\\n\\n` +
    `**${proposal.title}**\\n\\n` +
    `${proposal.description}\\n\\n` +
    `**Author:** @${proposal.author}\\n` +
    `**Voting Period:** 24 hours\\n` +
    `**Quorum:** 60% required\\n\\n` +
    `Vote below 👇`;

  const opts = {
    parse_mode: 'Markdown',
    reply_markup: {
      inline_keyboard: [
        [
          { text: '✅ For', callback_data: `vote_${proposalId}_for` },
          { text: '❌ Against', callback_data: `vote_${proposalId}_against` },
          { text: '🟡 Abstain', callback_data: `vote_${proposalId}_abstain` },
        ],
      ],
    },
  };

  const sent = await bot.sendMessage(GROUP_ID, message, opts);
  ProposalDB.setMessageId(proposalId, sent.message_id);

  bot.sendMessage(chatId, `✅ Proposal ${proposalId} approved and posted to The Order.`);
});

// Command: /reject [id]
bot.onText(/\/reject ([A-Z0-9]+)/, async (msg, match) => {
  const chatId = msg.chat.id;
  const userId = msg.from.id;

  if (!isAdmin(userId)) {
    return bot.sendMessage(chatId, '⚠️ Admin-only command.');
  }

  const proposalId = match[1];
  const proposal = ProposalDB.getById(proposalId);

  if (!proposal || proposal.status !== 'pending') {
    return bot.sendMessage(chatId, `⚠️ Proposal ${proposalId} not found.`);
  }

  ProposalDB.deletePending(proposalId);
  bot.sendMessage(chatId, `❌ Proposal ${proposalId} rejected.`);
});

// Handle votes
bot.on('callback_query', async (query) => {
  console.log('🔘 [CALLBACK] Received:', query.data, 'from', query.from.username);
  
  const userId = query.from.id;
  const username = query.from.username || query.from.first_name;
  const data = query.data;

  if (!data.startsWith('vote_')) {
    console.log('⚠️  [CALLBACK] Not a vote callback, ignoring');
    return;
  }
  
  console.log('✅ [CALLBACK] Processing vote...');

  const [, proposalId, vote] = data.split('_');

  const proposal = ProposalDB.getById(proposalId);

  if (!proposal) {
    return bot.answerCallbackQuery(query.id, { text: '⚠️ Proposal not found.' });
  }

  if (proposal.status !== 'active') {
    return bot.answerCallbackQuery(query.id, { text: '⚠️ Voting closed.' });
  }

  // Check if already voted
  if (ProposalDB.hasVoted(proposalId, userId)) {
    return bot.answerCallbackQuery(query.id, { text: '⚠️ You already voted.' });
  }

  // Record vote
  console.log(`📝 [VOTE] Recording vote "${vote}" for user ${userId}`);
  ProposalDB.vote(proposalId, userId, vote);
  console.log('💾 [VOTE] Vote saved to database');

  // Update message
  console.log('🔄 [VOTE] Updating proposal message...');
  try {
    await updateProposalMessage(proposalId);
    console.log('✅ [VOTE] Message updated successfully');
  } catch (e) {
    console.error('❌ [VOTE] Failed to update message:', e.message);
  }

  bot.answerCallbackQuery(query.id, { text: `✅ Vote recorded: ${vote}` });
  console.log('✅ [VOTE] Callback answered');
});

// Update proposal message with current tally
async function updateProposalMessage(proposalId) {
  console.log('📊 [UPDATE] Updating proposal:', proposalId);
  
  const proposal = ProposalDB.getById(proposalId);
  const votes = ProposalDB.getVotes(proposalId);
  
  const forCount = votes.for.length;
  const againstCount = votes.against.length;
  const abstainCount = votes.abstain.length;
  const totalVotes = forCount + againstCount + abstainCount;
  
  console.log(`📊 [UPDATE] Tallies: For=${forCount}, Against=${againstCount}, Abstain=${abstainCount}`);

  const message =
    `🗳️ **PROPOSAL**\\n\\n` +
    `**${proposal.title}**\\n\\n` +
    `${proposal.description}\\n\\n` +
    `**Author:** @${proposal.author}\\n` +
    `**Status:** ${proposal.status}\\n\\n` +
    `**Current Votes:**\\n` +
    `✅ For: ${forCount}\\n` +
    `❌ Against: ${againstCount}\\n` +
    `🟡 Abstain: ${abstainCount}\\n` +
    `**Total:** ${totalVotes}`;

  const opts = {
    parse_mode: 'Markdown',
    reply_markup: {
      inline_keyboard: [
        [
          { text: `✅ For (${forCount})`, callback_data: `vote_${proposalId}_for` },
          { text: `❌ Against (${againstCount})`, callback_data: `vote_${proposalId}_against` },
          { text: `🟡 Abstain (${abstainCount})`, callback_data: `vote_${proposalId}_abstain` },
        ],
      ],
    },
  };

  try {
    await bot.editMessageText(message, {
      chat_id: GROUP_ID,
      message_id: proposal.messageId,
      ...opts,
    });
  } catch (e) {
    console.error('Failed to update message:', e.message);
  }
}

// Command: /proposals
bot.onText(/\/proposals/, async (msg) => {
  const chatId = msg.chat.id;
  const active = ProposalDB.getActive();

  if (active.length === 0) {
    return bot.sendMessage(chatId, '📋 No active proposals.');
  }

  const list = active
    .map(
      (p, i) =>
        `${i + 1}. **${p.title}**\\n   ID: ${p.id}\\n   Expires: ${new Date(p.expiresAt).toLocaleString()}`
    )
    .join('\\n\\n');

  bot.sendMessage(chatId, `📋 **Active Proposals**\\n\\n${list}`, { parse_mode: 'Markdown' });
});

// Auto-close expired proposals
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

    const result = {
      passed,
      quorumMet,
      quorumRequired,
      totalVotes,
      forCount,
      againstCount,
      abstainCount,
      closedAt: Date.now(),
    };

    ProposalDB.closeProposal(proposal.id, result);

    // Announce result
    const resultMsg =
      `🗳️ **VOTING CLOSED**\\n\\n` +
      `**${proposal.title}**\\n\\n` +
      `**Result:** ${passed ? '✅ PASSED' : '❌ FAILED'}\\n` +
      `**Quorum Met:** ${quorumMet ? 'Yes' : `No (${totalVotes}/${quorumRequired})`}\\n\\n` +
      `**Final Votes:**\\n` +
      `✅ For: ${forCount}\\n` +
      `❌ Against: ${againstCount}\\n` +
      `🟡 Abstain: ${abstainCount}`;

    await bot.sendMessage(GROUP_ID, resultMsg, { parse_mode: 'Markdown' });

    // Update original message (remove buttons)
    try {
      await bot.editMessageReplyMarkup(
        { inline_keyboard: [] },
        { chat_id: GROUP_ID, message_id: proposal.messageId }
      );
    } catch {}
  }
}, 60000); // Check every minute

console.log('🗳️ Governance Bot running...');
