// DonutDash AKC withdrawal sender.
//
// Runs on the VPS (never on Vercel). Connects to Postgres as the akc_sender
// role, which can only call the eight sender functions in
// supabase/akc-withdrawals.sql — no table access, no other customer data.
//
// THE RULE that keeps it from ever paying twice: a transaction is signed, its
// signature is saved in the database, and only THEN is it broadcast. A
// signature names a transaction before it reaches the chain, so after any
// crash the worker asks the chain about the saved signature instead of
// guessing:
//   - found and succeeded  → confirmed
//   - not found and its blockhash has expired → it can never land → retry
//     with a new transaction, or fail and return the AKC after max attempts
//   - not found, blockhash still valid → wait
// A row in 'signing' has no signature yet, which means nothing was broadcast,
// so it is safe to put back in the queue.

import fs from 'node:fs'
import crypto from 'node:crypto'
import pg from 'pg'
import bs58 from 'bs58'
import {
  ComputeBudgetProgram, Connection, Keypair, PublicKey, Transaction, TransactionInstruction,
} from '@solana/web3.js'
import {
  createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token'

// ── config ────────────────────────────────────────────────────────────────
loadDotEnv(new URL('./.env', import.meta.url))
const env = (k, d) => {
  const v = process.env[k] ?? d
  if (v === undefined || v === '') throw new Error(`Missing ${k}`)
  return v
}
const CLUSTER = env('SOLANA_CLUSTER', 'devnet')
const RPC_URL = env('SOLANA_RPC_URL', CLUSTER === 'mainnet-beta' ? 'https://api.mainnet-beta.solana.com' : 'https://api.devnet.solana.com')
const MINT = new PublicKey(env('AKC_MINT'))
const DECIMALS = Number(env('AKC_DECIMALS', '9'))
const POLL_MS = Number(env('POLL_MS', '30000'))
const PRIORITY = Number(env('PRIORITY_MICROLAMPORTS', '20000'))
const LOW_SOL = Number(env('LOW_SOL_ALERT', '0.1'))
const LOW_AKC = Number(env('LOW_AKC_ALERT', '500000'))
const EVENTS_URL = process.env.APP_EVENTS_URL || ''
const EVENTS_SECRET = process.env.AKC_SENDER_WEBHOOK_SECRET || ''
const MEMO_PROGRAM = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr')

const hot = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(env('HOT_WALLET_KEYPAIR'), 'utf8'))))
const hotAta = getAssociatedTokenAddressSync(MINT, hot.publicKey)
const conn = new Connection(RPC_URL, 'confirmed')
// SSL is on for Supabase; DATABASE_SSL=false only for a local test database.
const db = new pg.Pool({
  connectionString: env('DATABASE_URL'),
  max: 1,
  ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
})

const log = (...a) => console.log(new Date().toISOString(), ...a)

// ── database calls (functions only; this role cannot touch tables) ────────
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0] ?? null
const claim = () => one('select * from dd_akc_claim_withdrawal()').then((r) => (r && r.id ? r : null))
const markSent = (id, sig, bh, lvbh) => one('select * from dd_akc_mark_sent($1, $2, $3, $4)', [id, sig, bh, lvbh])
const markConfirmed = (id, sig) => one('select * from dd_akc_mark_confirmed($1, $2)', [id, sig])
const expireAttempt = (id, err) => one('select * from dd_akc_expire_attempt($1, $2)', [id, err])
const failUnsent = (id, err) => one('select * from dd_akc_fail_unsent($1, $2)', [id, err])
const sentRows = async () => (await db.query('select * from dd_akc_sent_withdrawals()')).rows
const resetStale = () => one('select dd_akc_reset_stale_signing(300) as n').then((r) => Number(r?.n ?? 0))

// ── events back to the app (customer texts, admin alerts) ─────────────────
async function emit(event, detail = {}) {
  if (!EVENTS_URL || !EVENTS_SECRET) { log('event (no webhook configured)', event, detail); return }
  const body = JSON.stringify({ event, ...detail, at: new Date().toISOString() })
  const sig = crypto.createHmac('sha256', EVENTS_SECRET).update(body).digest('hex')
  try {
    await fetch(EVENTS_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-akc-signature': sig }, body })
  } catch (e) {
    log('event delivery failed', event, e.message)
  }
}

// ── step 1: settle everything already broadcast ───────────────────────────
async function settleSent() {
  const rows = await sentRows()
  if (!rows.length) return
  const { value: statuses } = await conn.getSignatureStatuses(rows.map((r) => r.signature), { searchTransactionHistory: true })
  // Finalized height: only once a FINALIZED block is past the deadline can we be
  // sure the transaction can never land, so a retry can never pay twice.
  const height = await conn.getBlockHeight('finalized')
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    const st = statuses[i]
    if (st && st.err == null && st.confirmationStatus === 'finalized') {
      await markConfirmed(r.id, r.signature)
      log('confirmed', r.id, r.signature)
      await emit('confirmed', { withdrawal_id: r.id, signature: r.signature })
    } else if (st && st.err != null) {
      // Landed but failed on chain: no tokens moved. Retry or fail.
      const after = await expireAttempt(r.id, `on-chain error: ${JSON.stringify(st.err)}`)
      log('on-chain failure', r.id, after?.status)
      if (after?.status === 'failed') await emit('failed', { withdrawal_id: r.id, reason: 'on-chain error' })
    } else if (!st && height > Number(r.last_valid_block_height)) {
      // Never seen and can no longer land.
      const after = await expireAttempt(r.id, 'blockhash expired before landing')
      log('expired', r.id, after?.status)
      if (after?.status === 'failed') await emit('failed', { withdrawal_id: r.id, reason: 'expired' })
    }
    // else: still in flight — check again next pass.
  }
}

// ── step 2: send the next approved withdrawal ─────────────────────────────
async function sendNext() {
  const w = await claim()
  if (!w) return false

  let ix
  try {
    const owner = new PublicKey(w.address)
    // Throws for an address that is not a normal wallet (off-curve).
    const destAta = getAssociatedTokenAddressSync(MINT, owner)
    const units = BigInt(w.amount) * 10n ** BigInt(DECIMALS)
    ix = [
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY }),
      createAssociatedTokenAccountIdempotentInstruction(hot.publicKey, destAta, owner, MINT),
      createTransferCheckedInstruction(hotAta, MINT, destAta, hot.publicKey, units, DECIMALS),
      new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(`akc-withdrawal:${w.id}`) }),
    ]
  } catch (e) {
    await failUnsent(w.id, `cannot send to this address: ${e.message}`)
    log('failed before sending', w.id, e.message)
    await emit('failed', { withdrawal_id: w.id, reason: 'bad address' })
    return true
  }

  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed')
  const tx = new Transaction({ feePayer: hot.publicKey, blockhash, lastValidBlockHeight }).add(...ix)
  tx.sign(hot)
  const signature = bs58.encode(tx.signature)

  // THE RULE: save first, broadcast second.
  await markSent(w.id, signature, blockhash, lastValidBlockHeight)
  try {
    await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false, maxRetries: 5 })
    log('sent', w.id, w.amount, 'AKC →', w.address, signature)
  } catch (e) {
    // Preflight refused it (usually an empty hot wallet). It was not
    // broadcast, so it cannot land; settleSent() retries it once the
    // blockhash expires, and fails it after max attempts.
    log('broadcast refused', w.id, e.message)
    await emit('alert', { withdrawal_id: w.id, reason: `broadcast refused: ${String(e.message).slice(0, 200)}` })
  }
  return true
}

// ── housekeeping: low balance and reconciliation ──────────────────────────
let lastBalanceCheck = 0
async function checkBalances() {
  if (Date.now() - lastBalanceCheck < 15 * 60_000) return
  lastBalanceCheck = Date.now()
  const sol = (await conn.getBalance(hot.publicKey)) / 1e9
  let akc = 0
  try { akc = Number((await conn.getTokenAccountBalance(hotAta)).value.uiAmount ?? 0) } catch { akc = 0 }
  if (sol < LOW_SOL || akc < LOW_AKC) {
    await emit('alert', { reason: `hot wallet low: ${sol.toFixed(3)} SOL, ${Math.round(akc).toLocaleString('en-US')} AKC` })
  }
}

let lastReconcile = 0
async function reconcile() {
  if (Date.now() - lastReconcile < 24 * 3600_000) return
  lastReconcile = Date.now()
  const since = new Date(Date.now() - 24 * 3600_000)
  const known = new Set((await db.query('select * from dd_akc_known_signatures($1)', [since])).rows.map((r) => Object.values(r)[0]))
  const chain = await conn.getSignaturesForAddress(hotAta, { limit: 1000 })
  const unknown = chain.filter((c) => c.err == null && c.blockTime && c.blockTime * 1000 >= since.getTime() && !known.has(c.signature))
  if (unknown.length) {
    // Includes top-ups INTO the hot wallet, which are expected: the alert
    // lists them so the owner can tick off their own transfers.
    await emit('alert', { reason: `reconciliation: ${unknown.length} hot-wallet AKC transaction(s) not issued by the sender`, signatures: unknown.map((u) => u.signature).slice(0, 20) })
  }
  log('reconciled', chain.length, 'chain tx,', unknown.length, 'unrecognised')
}

// ── main loop ─────────────────────────────────────────────────────────────
async function tick() {
  await settleSent()
  // Send everything approved, one at a time, settling as we go.
  for (let i = 0; i < 20 && (await sendNext()); i++) { /* next */ }
  await checkBalances()
  await reconcile()
}

log(`akc-sender starting: ${CLUSTER}, mint ${MINT.toBase58()}, hot wallet ${hot.publicKey.toBase58()}`)
const stale = await resetStale()
if (stale) log('requeued', stale, 'stale signing row(s)')

let stopping = false
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopping = true; log('stopping after this pass') })
while (!stopping) {
  try { await tick() } catch (e) { log('tick error', e.message) }
  await new Promise((r) => setTimeout(r, POLL_MS))
}
await db.end()

// Minimal .env loader, so the service needs no extra package for it.
function loadDotEnv(url) {
  try {
    for (const line of fs.readFileSync(url, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '')
    }
  } catch { /* no .env: rely on the environment */ }
}
