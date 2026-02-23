import fetch from 'node-fetch';
import dotenv from 'dotenv';

dotenv.config();

const HELIUS_API_KEY = process.env.HELIUS_API_KEY || 'e45878a7-25fb-4b1a-9f3f-3ed1d643b319';
const PAYMENT_WALLET = process.env.PAYMENT_WALLET || '5KdsadVfCb4NAWee9CRswcHYoVt4DagaCmtXkhnD49vq';
const REQUIRED_AMOUNT = 0.25; // SOL
const LAMPORTS_PER_SOL = 1_000_000_000;

/**
 * Check if a group has paid the activation fee
 * @param {string} chatId - Telegram chat ID (used as memo)
 * @param {number} sinceTimestamp - Only check transactions after this time (ms)
 * @returns {Promise<{paid: boolean, tx?: string, amount?: number, wallet?: string}>}
 */
export async function checkPayment(chatId, sinceTimestamp = null) {
  try {
    const url = `https://api.helius.xyz/v0/addresses/${PAYMENT_WALLET}/transactions?api-key=${HELIUS_API_KEY}&limit=100`;
    
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Helius API error: ${response.status}`);
    }

    const transactions = await response.json();

    // Look for transfer with chatId in memo
    for (const tx of transactions) {
      // Skip if too old
      if (sinceTimestamp && tx.timestamp * 1000 < sinceTimestamp) continue;

      // Check if this is a transfer TO our wallet
      const nativeTransfers = tx.nativeTransfers || [];
      for (const transfer of nativeTransfers) {
        if (transfer.toUserAccount !== PAYMENT_WALLET) continue;
        if (transfer.amount < REQUIRED_AMOUNT * LAMPORTS_PER_SOL) continue;

        // Check memo for chatId
        const memo = tx.description || '';
        const memoLower = memo.toLowerCase();
        const chatIdClean = chatId.toString().toLowerCase();

        if (memoLower.includes(chatIdClean)) {
          return {
            paid: true,
            tx: tx.signature,
            amount: transfer.amount / LAMPORTS_PER_SOL,
            wallet: transfer.fromUserAccount,
            timestamp: tx.timestamp * 1000,
          };
        }
      }

      // Also check tokenTransfers for USDC/other tokens (optional)
      // For now, only native SOL
    }

    return { paid: false };
  } catch (error) {
    console.error('Payment verification error:', error);
    return { paid: false, error: error.message };
  }
}

/**
 * Check payment using RPC fallback (if Helius fails)
 */
export async function checkPaymentRPC(chatId, sinceTimestamp = null) {
  try {
    const rpcUrl = 'https://api.mainnet-beta.solana.com';
    
    const response = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getSignaturesForAddress',
        params: [PAYMENT_WALLET, { limit: 100 }],
      }),
    });

    const data = await response.json();
    if (data.error) throw new Error(data.error.message);

    const signatures = data.result || [];

    // Check each transaction
    for (const sig of signatures) {
      if (sinceTimestamp && sig.blockTime * 1000 < sinceTimestamp) continue;

      // Get transaction details
      const txResponse = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'getTransaction',
          params: [sig.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }],
        }),
      });

      const txData = await txResponse.json();
      if (txData.error) continue;

      const tx = txData.result;
      if (!tx) continue;

      // Check memo program for chatId
      const instructions = tx.transaction.message.instructions || [];
      for (const ix of instructions) {
        if (ix.programId === 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr') {
          const memo = ix.parsed || '';
          if (memo.toLowerCase().includes(chatId.toString().toLowerCase())) {
            // Found matching memo - check amount
            const preBalances = tx.meta.preBalances;
            const postBalances = tx.meta.postBalances;
            
            // Simple check: if our wallet balance increased
            const accountKeys = tx.transaction.message.accountKeys;
            const ourIndex = accountKeys.findIndex(k => k.pubkey === PAYMENT_WALLET);
            
            if (ourIndex >= 0) {
              const received = (postBalances[ourIndex] - preBalances[ourIndex]) / LAMPORTS_PER_SOL;
              if (received >= REQUIRED_AMOUNT) {
                return {
                  paid: true,
                  tx: sig.signature,
                  amount: received,
                  wallet: accountKeys[0].pubkey, // Assume first account is sender
                  timestamp: sig.blockTime * 1000,
                };
              }
            }
          }
        }
      }
    }

    return { paid: false };
  } catch (error) {
    console.error('RPC payment verification error:', error);
    return { paid: false, error: error.message };
  }
}

/**
 * Verify payment with fallback
 */
export async function verifyPayment(chatId, sinceTimestamp = null) {
  // Try Helius first (easier parsing)
  let result = await checkPayment(chatId, sinceTimestamp);
  
  if (!result.paid && result.error) {
    // Fallback to RPC
    console.log('Helius failed, trying RPC fallback...');
    result = await checkPaymentRPC(chatId, sinceTimestamp);
  }

  return result;
}

export { PAYMENT_WALLET, REQUIRED_AMOUNT };

export default {
  checkPayment,
  checkPaymentRPC,
  verifyPayment,
  PAYMENT_WALLET,
  REQUIRED_AMOUNT,
};
