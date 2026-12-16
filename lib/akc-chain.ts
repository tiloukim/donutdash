// AKC Phase 2 — read-only Solana lookups for the app (no keys here, ever).
// The sending side lives in services/akc-sender on the VPS.

export const AKC_MINT = process.env.AKC_MINT || 'DGcoR98mryGSbvopz1Jtdv7z6rZV73GZboTzMyFDywkw'
export const SOLANA_CLUSTER = (process.env.NEXT_PUBLIC_SOLANA_CLUSTER || 'devnet') as 'devnet' | 'mainnet-beta'
const RPC = process.env.SOLANA_RPC_URL ||
  (SOLANA_CLUSTER === 'mainnet-beta' ? 'https://api.mainnet-beta.solana.com' : 'https://api.devnet.solana.com')

export function solscanTx(signature: string) {
  return `https://solscan.io/tx/${signature}${SOLANA_CLUSTER === 'devnet' ? '?cluster=devnet' : ''}`
}

async function rpc<T>(method: string, params: unknown[]): Promise<T | null> {
  try {
    const res = await fetch(RPC, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      cache: 'no-store',
    })
    const j = await res.json()
    return (j?.result ?? null) as T | null
  } catch {
    return null
  }
}

/** SOL and AKC held by the hot wallet, for the admin page. Null when unset or unreachable. */
export async function hotWalletBalances(): Promise<{ address: string; sol: number | null; akc: number | null } | null> {
  const address = process.env.AKC_HOT_WALLET_ADDRESS
  if (!address) return null
  const [bal, toks] = await Promise.all([
    rpc<{ value: number }>('getBalance', [address]),
    rpc<{ value: { account: { data: { parsed: { info: { tokenAmount: { uiAmount: number } } } } } }[] }>(
      'getTokenAccountsByOwner', [address, { mint: AKC_MINT }, { encoding: 'jsonParsed' }]),
  ])
  return {
    address,
    sol: bal ? bal.value / 1e9 : null,
    akc: toks ? toks.value.reduce((n, t) => n + (t.account.data.parsed.info.tokenAmount.uiAmount || 0), 0) : null,
  }
}

/** What 1,000 real AKC sells for on Raydium today, in USD; null when unknown.
 *  Always the mainnet pool, whatever SOLANA_CLUSTER is: the price shown to
 *  customers and shop owners is the real coin's, even while withdrawals are
 *  still tested on devnet. */
export async function marketUsdPer1000(): Promise<number | null> {
  const pool = process.env.AKC_RAYDIUM_POOL || '5Es5dwfRK4fKhZhXS9mPKSEv477gnu2bTWH5QwWUaC5x'
  const SOL = 'So11111111111111111111111111111111111111112'
  try {
    const [p, s] = await Promise.all([
      fetch(`https://api-v3.raydium.io/pools/info/ids?ids=${pool}`, { next: { revalidate: 300 } }).then((r) => r.json()),
      fetch(`https://lite-api.jup.ag/price/v3?ids=${SOL}`, { next: { revalidate: 300 } }).then((r) => r.json()),
    ])
    const info = p?.data?.[0]
    const solUsd = Number(s?.[SOL]?.usdPrice)
    if (!info || !solUsd) return null
    // Pool price is quoted as mintB per mintA; work out SOL per AKC either way round.
    const solPerAkc = info.mintA?.address === SOL ? 1 / Number(info.price) : Number(info.price)
    return Number.isFinite(solPerAkc) ? solPerAkc * solUsd * 1000 : null
  } catch {
    return null
  }
}
