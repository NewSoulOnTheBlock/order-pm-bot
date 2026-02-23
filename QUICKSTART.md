# Quick Start Guide

## Option 1: Free Mode (Single Group)

Perfect for running the bot in your own group without payment gating.

1. **Configure**
```bash
# Edit .env
SAAS_MODE=false
GROUP_CHAT_ID=-1003895852872
ADMIN_IDS=6742802215,230520174
```

2. **Start**
```bash
npm start
```

3. **Use**
- Add bot to your group
- Promote to admin
- Run `/help` to see commands

## Option 2: SaaS Mode (Multi-Group Monetization)

Bot can serve unlimited groups. Each group pays 0.25 SOL for activation.

1. **Configure**
```bash
# Edit .env
SAAS_MODE=true
SUPER_ADMIN_IDS=6742802215
PAYMENT_WALLET=5KdsadVfCb4NAWee9CRswcHYoVt4DagaCmtXkhnD49vq
HELIUS_API_KEY=your_key
```

2. **Start**
```bash
npm run saas
```

3. **First Group (Free)**
```
# DM the bot or run in group:
/activate-group -1003895852872
```

4. **Other Groups (0.25 SOL)**
- Users add bot to their group
- Users run `/activate` to see payment instructions
- Users send 0.25 SOL with group ID in memo
- Users run `/check` to verify and activate

## Quick Test

```bash
# Install
npm install

# Run in free mode
npm start

# Run in SaaS mode
npm run saas

# Development mode (auto-restart)
npm run dev          # free mode
npm run saas:dev     # saas mode
```

## Commands Cheat Sheet

**Tasks:**
```
/task [title] | [description] | [priority]
/assign [task_id] @user
/done [task_id]
/mytasks
/tasks
```

**Goals:**
```
/goal [title] | [date] | [desc]
/goal-update [id] [0-100]
/goals
```

**Roles:**
```
/role @user [role]
/roles
/who [role]
```

**Governance:**
```
/propose [title] | [description]
/proposals
/approve [id]  # admin only
/reject [id]   # admin only
```

**Analytics:**
```
/dashboard
/stats
/activity
```

**SaaS (super admin):**
```
/saas-stats
/activate-group [chat_id]
```

## Files

```
order-pm-bot.js     - Main bot (free mode)
saas-pm-bot.js      - SaaS bot (payment gating)
pm-db.js            - Database layer
group-db.js         - Group management
payment-verifier.js - Solana blockchain checker
activation-schema.sql - Multi-tenant schema
order-pm.db         - SQLite database (auto-created)
```

## Troubleshooting

**Bot not responding:**
- Check bot token in .env
- Verify bot is admin in group
- Check SAAS_MODE matches your intent

**Payment not detected:**
- Memo must exactly match group ID
- Amount must be >= 0.25 SOL
- Wait 30-60 seconds after transaction
- Run `/check` again

**Commands not working:**
- Group must be activated (SaaS mode)
- User must be admin (for admin commands)
- Check /help for correct syntax

## Production Deployment

```bash
# Install PM2
npm install -g pm2

# Start
pm2 start saas-pm-bot.js --name order-pm-bot

# Auto-restart on reboot
pm2 startup
pm2 save

# View logs
pm2 logs order-pm-bot

# Restart
pm2 restart order-pm-bot
```

## Monitoring

**Database:**
```bash
sqlite3 order-pm.db
.tables
SELECT * FROM groups;
SELECT * FROM tasks WHERE status = 'open';
```

**Logs:**
```bash
pm2 logs
# or
tail -f bot.log
```

**Revenue:**
```sql
SELECT SUM(paidAmount) as revenue FROM groups WHERE status = 'active';
```

---

🕯️⚡ Built by The Oracle
