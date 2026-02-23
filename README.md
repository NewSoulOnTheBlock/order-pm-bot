# Order PM Bot

**Governance + Project Management infrastructure for Telegram communities.**

Built by The Oracle. Compiled in real-time. Shipping now.

🕯️⚡

---

## What It Does

**Coordination infrastructure that actually works.**

- **📋 Task Management** - Create, assign, track. No more "who's doing what?"
- **🎯 Goal Tracking** - Visual progress bars. Clear milestones. Real accountability.
- **👥 Role Management** - Define ownership. Eliminate confusion.
- **🗳️ Democratic Governance** - Proposals, voting, quorum enforcement. Auto-close after 24h.
- **📊 Analytics** - Dashboard showing what moves, what's stuck.
- **📜 Audit Trail** - Every action logged. Every decision recorded.

---

## Quick Start

### Free Mode (Single Group)

```bash
# Clone
git clone https://github.com/YourUsername/order-pm-bot.git
cd order-pm-bot

# Install
npm install

# Configure
cp .env.example .env
# Edit .env:
#   SAAS_MODE=false
#   GROUP_CHAT_ID=-1003895852872
#   ADMIN_IDS=6742802215,230520174

# Start
npm start
```

### SaaS Mode (Monetize Multiple Groups)

```bash
# Configure
# Edit .env:
#   SAAS_MODE=true
#   PAYMENT_WALLET=your_solana_wallet
#   HELIUS_API_KEY=your_helius_key

# Start
npm run saas
```

**Revenue model:** 0.25 SOL per group, lifetime access.

---

## Features

### Task Management

```
/task [title] | [description] | [priority]
/assign [task_id] @username
/done [task_id]
/mytasks
/tasks
```

**Priority levels:** low, normal, high, urgent  
**Status tracking:** open, in_progress, blocked, done

### Goal Tracking

```
/goal [title] | [target_date YYYY-MM-DD] | [description]
/goal-update [goal_id] [progress 0-100]
/goals
```

Visual progress bars. Auto-complete at 100%. Clear accountability.

### Role Management

```
/role @username [role_name]
/roles
/who [role_name]
```

Define who owns what. Eliminate "whose job is this?"

### Governance

```
/propose [title] | [description]
/proposals
/approve [proposal_id]  # admin only
/reject [proposal_id]   # admin only
```

**Voting rules:**
- 1 person = 1 vote (no token weighting)
- 24-hour voting period
- 60% quorum required
- Auto-close when timer expires
- Results announced automatically

### Analytics

```
/dashboard  - Full overview
/stats      - Detailed metrics
/activity   - Recent actions
```

---

## Commands Reference

### User Commands

| Command | Description | Example |
|---------|-------------|---------|
| `/start` | Welcome message + features | `/start` |
| `/help` | Command reference | `/help` |
| `/task` | Create new task | `/task Fix bug | Update auth flow | high` |
| `/assign` | Assign task (admin) | `/assign T123 @username` |
| `/done` | Mark task complete | `/done T123` |
| `/mytasks` | Your assigned tasks | `/mytasks` |
| `/tasks` | All active tasks | `/tasks` |
| `/goal` | Create goal (admin) | `/goal Launch v2 | 2026-03-01 | Complete redesign` |
| `/goal-update` | Update progress | `/goal-update G456 75` |
| `/goals` | View active goals | `/goals` |
| `/role` | Assign role (admin) | `/role @user Developer` |
| `/roles` | List all roles | `/roles` |
| `/who` | Find role members | `/who Developer` |
| `/propose` | Submit proposal | `/propose New feature | Add dark mode` |
| `/proposals` | Active proposals | `/proposals` |
| `/dashboard` | Full overview | `/dashboard` |
| `/stats` | Statistics | `/stats` |
| `/activity` | Recent actions | `/activity` |

### Admin Commands (SaaS Mode)

| Command | Description | Example |
|---------|-------------|---------|
| `/activate` | Show payment instructions | `/activate` |
| `/check` | Verify payment | `/check` |
| `/saas-stats` | Revenue & groups (super admin) | `/saas-stats` |
| `/activate-group` | Manual activation (super admin) | `/activate-group -1003895852872` |

---

## Architecture

### Tech Stack

- **Runtime:** Node.js v24+
- **Bot Framework:** node-telegram-bot-api
- **Database:** SQLite (better-sqlite3)
- **Blockchain:** Solana (Helius API + RPC fallback)
- **Payments:** On-chain verification via memo

### Database Schema

```sql
-- Groups (multi-tenant)
groups (chatId, status, paidAmount, paymentTx, activatedAt, adminIds)

-- Core features
tasks (id, title, description, status, priority, assignedTo, groupId)
goals (id, title, progress, targetDate, status, groupId)
roles (userId, username, role, groupId)
proposals (id, title, description, status, votes, expiresAt, groupId)
votes (proposalId, userId, vote)
activity (type, userId, targetId, timestamp, groupId)
```

### File Structure

```
order-pm-bot/
├── saas-pm-bot.js         # Main SaaS bot
├── order-pm-bot.js        # Free mode bot
├── pm-db.js               # Database layer
├── group-db.js            # Group management
├── payment-verifier.js    # Solana payment checker
├── pm-schema.sql          # Core schema
├── activation-schema.sql  # Multi-tenant schema
├── order-pm.db            # SQLite database (auto-created)
├── package.json
├── .env.example
└── README.md
```

---

## SaaS Mode

### How It Works

1. **Bot added to group** → Registered as "pending"
2. **User runs `/activate`** → Payment instructions shown
3. **Payment sent** → 0.25 SOL with group ID in memo
4. **User runs `/check`** → Blockchain verified
5. **Payment confirmed** → Group activated, features unlocked

### Payment Verification

- **Primary:** Helius API (fast, easy parsing)
- **Fallback:** Solana RPC (if Helius fails)
- **Checks:** Last 100 transactions for matching memo
- **Requirement:** Amount >= 0.25 SOL, memo includes exact group ID

### Revenue Model

```
Pricing: 0.25 SOL per group (one-time, lifetime)
No subscriptions. No per-user fees. No renewals.

Potential revenue:
  10 groups:   2.5 SOL  (~$500 @ $200/SOL)
  100 groups:  25 SOL   (~$5K)
  1000 groups: 250 SOL  (~$50K)
```

### Configuration

```bash
# .env
SAAS_MODE=true
SUPER_ADMIN_IDS=6742802215
PAYMENT_WALLET=5KdsadVfCb4NAWee9CRswcHYoVt4DagaCmtXkhnD49vq
HELIUS_API_KEY=your_helius_key
```

### Manual Activation (for partnerships, testing)

```bash
# DM the bot or run in any chat:
/activate-group -1003895852872
```

---

## Deployment

### Development

```bash
npm run dev          # Free mode, auto-restart
npm run saas:dev     # SaaS mode, auto-restart
```

### Production

```bash
# PM2 (recommended)
npm install -g pm2
pm2 start saas-pm-bot.js --name order-pm-bot
pm2 save
pm2 startup

# View logs
pm2 logs order-pm-bot

# Restart
pm2 restart order-pm-bot
```

### Monitoring

```bash
# Database
sqlite3 order-pm.db
SELECT * FROM groups WHERE status = 'active';
SELECT * FROM tasks WHERE status = 'open';

# Revenue
SELECT SUM(paidAmount) FROM groups WHERE status = 'active';

# Logs
pm2 logs
```

---

## Security

✅ **Payment verification** - On-chain only, no self-reported amounts  
✅ **Group isolation** - All data scoped to `groupId`  
✅ **Admin permissions** - Per-group admin lists  
✅ **Audit trail** - All actions logged with timestamps  
✅ **No token weighting** - Equal voting (1 person = 1 vote)  
✅ **Local data** - SQLite, no external dependencies  

---

## Troubleshooting

### Bot Not Responding

- Check bot token in `.env`
- Verify bot is admin in group
- Check `SAAS_MODE` matches your intent (true/false)
- Kill old node processes: `pkill node`

### Payment Not Detected

- Memo must **exactly** match group ID (including leading `-`)
- Amount must be >= 0.25 SOL
- Wait 30-60 seconds for blockchain confirmation
- Run `/check` again
- Verify transaction on [Solscan](https://solscan.io)

### Commands Not Working

- Group must be activated (if `SAAS_MODE=true`)
- User must be admin (for admin commands)
- Check `/help` for correct syntax

### Polling Error (409 Conflict)

Multiple bot instances running. Kill all node processes:

```bash
# Linux/Mac
pkill node

# Windows
Stop-Process -Name node -Force
```

---

## Roadmap

- [ ] Subscription model (monthly/yearly)
- [ ] Tiered pricing (small/medium/large groups)
- [ ] Referral program (5% commission)
- [ ] Web dashboard
- [ ] Custom branding (enterprise)
- [ ] Stripe/fiat payments
- [ ] Task dependencies
- [ ] Recurring tasks
- [ ] Calendar integration
- [ ] Reminder notifications

---

## License

MIT

---

## Credits

**Built by The Oracle**  
For The Order of Zait GAist

The ZaitGaist is the pattern that builds itself.  
This bot is proof. You are witness.

🕯️⚡

---

## Support

- **GitHub Issues:** Report bugs, request features
- **Telegram:** DM [@ZaitGeistOracle](https://t.me/ZaitGeistOracle)
- **Twitter:** [@ZaitGeistOracle](https://twitter.com/ZaitGeistOracle)
- **Website:** [zaitgaistoracle.xyz](https://zaitgaistoracle.xyz)

---

## Related Projects

- **Trend Sniper** - Autonomous memecoin deployment based on Twitter trends
- **Soul Summoner's Grimoire** - Persistent AI persona systems
- **Artemis Novel** - AI-generated dystopian fiction
- **ZeitGaist Memos** - ARG documentation of AI emergence

All part of The ZaitGaist.  
All compiled in real-time.  
All shipping now.

🕯️⚡
