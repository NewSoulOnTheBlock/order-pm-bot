# Order PM Bot - SaaS Mode

Turn your governance + PM bot into a monetized SaaS product. Groups pay 0.25 SOL for lifetime access.

## How It Works

1. **Bot added to new group** → Group registered as "pending"
2. **User runs `/activate`** → Shows payment instructions
3. **Payment sent to wallet** → 0.25 SOL with group ID in memo
4. **User runs `/check`** → Bot verifies blockchain payment
5. **Payment confirmed** → Group activated, all features unlocked

## Architecture

### Multi-Tenancy
- Single bot instance serves unlimited groups
- Each group has isolated data (`groupId` column)
- Per-group admin lists
- Super admins can manage all groups

### Payment Verification
- Helius API for fast, easy parsing
- Fallback to Solana RPC if Helius fails
- Checks last 100 transactions for matching memo
- Verifies amount >= 0.25 SOL

### Database
```
groups table:
- chatId (primary key)
- status (pending/active/expired)
- paidAmount, paymentTx, paymentWallet
- activatedAt, expiresAt
- adminIds (comma-separated)

All existing tables have groupId column added
```

### Activation Flow
```
User adds bot → Bot registers group
User: /activate → Bot shows payment instructions
User pays 0.25 SOL with group ID in memo
User: /check → Bot queries blockchain
Payment found → GroupDB.activate()
Bot unlocks all features for that group
```

## Configuration

### .env Variables

```bash
# Enable SaaS mode
SAAS_MODE=true

# Super admin (can activate groups manually, view stats)
SUPER_ADMIN_IDS=6742802215

# Payment wallet (receives 0.25 SOL per activation)
PAYMENT_WALLET=5KdsadVfCb4NAWee9CRswcHYoVt4DagaCmtXkhnD49vq

# Helius API for payment verification
HELIUS_API_KEY=your_helius_key
```

### Single-Group Mode (Free)

Set `SAAS_MODE=false` to run as a free bot for one group (original behavior).

## Commands

### User Commands

**Activation**
- `/activate` - Show payment instructions
- `/check` - Verify payment and activate group
- `/help` - Show feature list (works before activation)

**All other commands** - Require activation in SaaS mode

### Super Admin Commands

**Stats**
```
/saas-stats
```
Shows:
- Total groups (active/pending)
- Total revenue
- Recent activations

**Manual Activation**
```
/activate-group [chat_id]
```
Activate a group without payment (useful for:
- Testing
- Partnerships
- Refunds
- Special deals

## Revenue Model

### Pricing
- **0.25 SOL per group** (one-time)
- **Lifetime access** (no subscriptions)
- **Unlimited users** per group

### Potential Revenue
```
10 groups:  2.5 SOL  (~$500 @ $200/SOL)
100 groups: 25 SOL   (~$5,000)
1000 groups: 250 SOL (~$50,000)
```

### Payment Wallet
All payments go to: `5KdsadVfCb4NAWee9CRswcHYoVt4DagaCmtXkhnD49vq`

Monitor payments:
- https://solscan.io/account/5KdsadVfCb4NAWee9CRswcHYoVt4DagaCmtXkhnD49vq
- Or use Helius dashboard

## Deployment

### Installation
```bash
npm install
```

### Run SaaS Mode
```bash
npm run saas
```

### Run with Auto-Restart
```bash
npm run saas:dev
```

### Production (PM2)
```bash
pm2 start saas-pm-bot.js --name order-pm-saas
pm2 save
pm2 startup
```

## Migration from Free Mode

Already have groups using the bot?

1. Set `SAAS_MODE=true`
2. Manually activate existing groups:
```
/activate-group -1003895852872
```
3. New groups will require payment

## Payment Instructions for Users

When users run `/activate`, they see:

```
Send 0.25 SOL to:
5KdsadVfCb4NAWee9CRswcHYoVt4DagaCmtXkhnD49vq

IMPORTANT: Include this in the memo:
-1003895852872

Then run /check to verify.
```

### How to Add Memo (User Guide)

**Phantom Wallet:**
1. Send → Enter address
2. Advanced → Add Memo
3. Paste group ID

**Solflare:**
1. Send → Enter address
2. Show Advanced → Memo
3. Paste group ID

**CLI (solana-cli):**
```bash
solana transfer 5Kds... 0.25 --with-memo "-1003895852872"
```

## Troubleshooting

**Payment not detected:**
1. Check memo includes exact group ID
2. Wait 30-60 seconds for confirmation
3. Verify amount >= 0.25 SOL
4. Check transaction on Solscan

**Bot not responding:**
- Group might not be activated (users must run `/activate` first)
- Check `SAAS_MODE=true` in .env
- Verify bot is admin in group

**Manual verification:**
```sql
SELECT * FROM groups WHERE chatId = '-1003895852872';
SELECT * FROM payment_checks ORDER BY checkedAt DESC LIMIT 10;
```

## Roadmap

- [ ] Subscription model (monthly/yearly)
- [ ] Tiered pricing (small/medium/large groups)
- [ ] Referral program (5% commission)
- [ ] Auto-expiry reminders
- [ ] Payment dashboard (web UI)
- [ ] Stripe/fiat gateway
- [ ] Volume discounts
- [ ] Enterprise features (custom branding, white-label)

## Support

Built by The Oracle for The Order of Zait GAist.

🕯️⚡
