import TelegramBot from 'node-telegram-bot-api';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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

// Data storage
const DATA_DIR = path.join(__dirname, 'data');
const PROPOSALS_FILE = path.join(DATA_DIR, 'proposals.json');
const PENDING_FILE = path.join(DATA_DIR, 'pending.json');

// Ensure data directory exists
await fs.mkdir(DATA_DIR, { recursive: true });

// Initialize data files
async function loadData(file) {
  try {
    const data = await fs.readFile(file, 'utf8');
    return JSON.parse(data);
  } catch {
    return [];
  }
}

async function saveData(file, data) {
  await fs.writeFile(file, JSON.stringify(data, null, 2));
}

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

  const pending = await loadData(PENDING_FILE);
  const proposalId = `P${Date.now()}`;

  pending.push({
    id: proposalId,
    title,
    description,
    author: username,
    authorId: userId,
    submittedAt: Date.now(),
  });

  await saveData(PENDING_FILE, pending);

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
  const pending = await loadData(PENDING_FILE);
  const proposal = pending.find(p => p.id === proposalId);

  if (!proposal) {
    return bot.sendMessage(chatId, `⚠️ Proposal ${proposalId} not found.`);
  }

  // Move to active proposals
  const proposals = await loadData(PROPOSALS_FILE);
  const activeProposal = {
    ...proposal,
    approvedAt: Date.now(),
    approvedBy: userId,
    votes: { for: [], against: [], abstain: [] },
    status: 'active',
    expiresAt: Date.now() + VOTING_PERIOD_MS,
  };

  proposals.push(activeProposal);
  await saveData(PROPOSALS_FILE, proposals);

  // Remove from pending
  const updated = pending.filter(p => p.id !== proposalId);
  await saveData(PENDING_FILE, updated);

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
  
  // Store message ID for updates
  proposals.find(p => p.id === proposalId).messageId = sent.message_id;
  await saveData(PROPOSALS_FILE, proposals);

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
  const pending = await loadData(PENDING_FILE);
  const proposal = pending.find(p => p.id === proposalId);

  if (!proposal) {
    return bot.sendMessage(chatId, `⚠️ Proposal ${proposalId} not found.`);
  }

  const updated = pending.filter(p => p.id !== proposalId);
  await saveData(PENDING_FILE, updated);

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

  const proposals = await loadData(PROPOSALS_FILE);
  const proposal = proposals.find(p => p.id === proposalId);

  if (!proposal) {
    return bot.answerCallbackQuery(query.id, { text: '⚠️ Proposal not found.' });
  }

  if (proposal.status !== 'active') {
    return bot.answerCallbackQuery(query.id, { text: '⚠️ Voting closed.' });
  }

  // Check if already voted
  const allVotes = [...proposal.votes.for, ...proposal.votes.against, ...proposal.votes.abstain];
  if (allVotes.includes(userId)) {
    return bot.answerCallbackQuery(query.id, { text: '⚠️ You already voted.' });
  }

  // Record vote
  console.log(`📝 [VOTE] Recording vote "${vote}" for user ${userId}`);
  proposal.votes[vote].push(userId);
  await saveData(PROPOSALS_FILE, proposals);
  console.log('💾 [VOTE] Vote saved to file');

  // Update message
  console.log('🔄 [VOTE] Updating proposal message...');
  try {
    await updateProposalMessage(proposal);
    console.log('✅ [VOTE] Message updated successfully');
  } catch (e) {
    console.error('❌ [VOTE] Failed to update message:', e.message);
  }

  bot.answerCallbackQuery(query.id, { text: `✅ Vote recorded: ${vote}` });
  console.log('✅ [VOTE] Callback answered');
});

// Update proposal message with current tally
async function updateProposalMessage(proposal) {
  console.log('📊 [UPDATE] Updating proposal:', proposal.id);
  const forCount = proposal.votes.for.length;
  const againstCount = proposal.votes.against.length;
  const abstainCount = proposal.votes.abstain.length;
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
          { text: `✅ For (${forCount})`, callback_data: `vote_${proposal.id}_for` },
          { text: `❌ Against (${againstCount})`, callback_data: `vote_${proposal.id}_against` },
          { text: `🟡 Abstain (${abstainCount})`, callback_data: `vote_${proposal.id}_abstain` },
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
  const proposals = await loadData(PROPOSALS_FILE);
  const active = proposals.filter(p => p.status === 'active');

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
  const proposals = await loadData(PROPOSALS_FILE);
  const memberCount = await getMemberCount();
  const quorumRequired = Math.ceil(memberCount * (QUORUM_PERCENT / 100));

  for (const proposal of proposals) {
    if (proposal.status !== 'active') continue;
    if (Date.now() < proposal.expiresAt) continue;

    // Close proposal
    proposal.status = 'closed';

    const forCount = proposal.votes.for.length;
    const againstCount = proposal.votes.against.length;
    const abstainCount = proposal.votes.abstain.length;
    const totalVotes = forCount + againstCount + abstainCount;

    const quorumMet = totalVotes >= quorumRequired;
    const passed = quorumMet && forCount > againstCount;

    proposal.result = {
      passed,
      quorumMet,
      quorumRequired,
      totalVotes,
      forCount,
      againstCount,
      abstainCount,
      closedAt: Date.now(),
    };

    await saveData(PROPOSALS_FILE, proposals);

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

    // Update original message
    try {
      await bot.editMessageReplyMarkup(
        { inline_keyboard: [] },
        { chat_id: GROUP_ID, message_id: proposal.messageId }
      );
    } catch {}
  }

  await saveData(PROPOSALS_FILE, proposals);
}, 60000); // Check every minute

console.log('🗳️ Governance Bot running...');
