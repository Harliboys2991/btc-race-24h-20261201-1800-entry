// Half-hour momentum bot for the make.fun 24-hour BTC race.
//
// The harness speaks agent-fun/bars-replay/v1: it sends one hello line, then
// one batch per minute carrying that minute's bar, and this bot answers every
// batch with exactly one reply line holding its orders. Orders decided on a
// bar fill at the next bar's open and pay a 4 bps fee, 2 bps of slippage and
// the pool's own price impact, so a full-size round trip costs roughly
// 26 bps. A bot that trades on every wiggle pays that cost again and again
// and ends underwater; this one trades rarely and only with the trend.
//
// Strategy, long only, one position at a time, all of the cash each trade:
//   Entry: the 30-bar (half-hour) return is at least +0.4%. A half-hour move
//     that size is a real push, not noise, and it still leaves most of a
//     multi-hour climb ahead of the entry instead of behind it.
//   Exit: a trailing stop. Once the best close since entry stands +1.0% over
//     the entry close, the bot sells the whole position when a close falls
//     1.0% below that peak, banking the climb and stepping aside on the fade.
//   Guard: a hard stop sells at -1.0% under the entry close, so a failed
//     entry costs about one percent, never more. After any exit the bot
//     waits 30 bars before the next entry, so one whipsaw cannot retrigger
//     it on the same move.
//
// The parameters were chosen because they make money on two different
// 24-hour dev windows, not because they squeeze the last dollar out of one:
// a setting that only works on a single window is curve-fitting, and the
// race window is a third window nobody has seen yet.
//
// Every comparison is exact bigint arithmetic on the raw integer closes,
// cross-multiplied against basis-point thresholds. No floats, no clock, no
// network, no randomness and no files, so two runs on the same bars produce
// the same orders byte for byte.

import { createInterface } from 'node:readline';

// ------------------------------------------------------------------- tuning

/** Bars of lookback for the half-hour momentum return. */
const LOOKBACK_BARS = 30;
/** Entry threshold: close at least +0.4% over the close 30 bars back. */
const ENTER_BPS_NUM = 10040n;
/** The trailing stop arms once the peak close is +1.0% over entry. */
const ARM_BPS_NUM = 10100n;
/** Armed trailing stop: sell 1.0% below the peak close. */
const TRAIL_BPS_NUM = 9900n;
/** Hard stop: sell 1.0% below the entry close. */
const STOP_BPS_NUM = 9900n;
/** Bars to sit out after an exit before the next entry may fire. */
const COOLDOWN_BARS = 30;
/** Widest fill move accepted past the deciding close, in basis points. */
const MAX_SLIPPAGE_BPS = 100;
/** Smallest buy the market takes, in quote units (1 USDC). */
const MIN_NOTIONAL = 1000000n;
/** Denominator every basis-point comparison is cross-multiplied against. */
const BPS_DEN = 10000n;

// ------------------------------------------------------------- wire shapes

interface HelloSymbol {
  symbol: string;
  mint: string;
  price_scale: number;
  qty_scale: number;
}

interface Hello {
  type: 'hello';
  protocol: string;
  seed: string;
  symbols: HelloSymbol[];
  capital: { quote: string; quote_scale: number; quote_units: string };
  bar_interval: string;
  first_close_ms: number;
  caps: {
    max_open_positions: number;
    max_orders_per_bar: number;
    max_weight_bps: number;
    shorts: boolean;
    leverage: boolean;
  };
  fees: { fee_bps: number; slippage_bps: number; min_notional_quote_units: string };
  latency_bars: number;
  warmup_bars?: number;
}

interface Bar {
  symbol: string;
  t: number;
  o: string;
  h: string;
  l: string;
  c: string;
  v: string | null;
  o_depth: string[];
  c_depth: string[];
}

interface Position {
  symbol: string;
  qty: string;
  cost_quote_units: string;
}

interface Batch {
  type: 'batch';
  seq: number;
  t: number;
  bars: Bar[];
  fills: unknown[];
  account: {
    cash_quote_units: string;
    positions: Position[];
    equity_quote_units: string;
  };
}

type Order =
  | {
      side: 'buy';
      client_id: string;
      symbol: string;
      notional_quote_units: string;
      max_slippage_bps: number;
    }
  | {
      side: 'sell';
      client_id: string;
      symbol: string;
      qty: string;
      max_slippage_bps: number;
    };

// ------------------------------------------------------------------- state

/** The one symbol this bot trades, taken from the hello universe. */
let symbol = 'CBBTC';
/** Warm-up batches before the scored window; orders on them are rejected. */
let warmupBars = 0;
/** Close of every bar seen so far, indexed by batch seq. */
const closes: bigint[] = [];
/** Close the current position was decided on, null while flat. */
let entryClose: bigint | null = null;
/** Best close seen since entry, for the trailing stop. */
let peakClose: bigint | null = null;
/** Seq of the last exit decision, for the cooldown. */
let lastExitSeq = -COOLDOWN_BARS;
/** Running counter so every order carries a fresh deterministic client id. */
let orderCounter = 0;

function nextClientId(): string {
  orderCounter += 1;
  return 'o' + orderCounter;
}

function reply(seq: number, orders: Order[]): void {
  process.stdout.write(JSON.stringify({ type: 'reply', seq, orders }) + '\n');
}

// ------------------------------------------------------------------ decide

function decide(batch: Batch): Order[] {
  const bar = batch.bars.find((b) => b.symbol === symbol) ?? batch.bars[0];
  if (!bar) return [];
  const close = BigInt(bar.c);
  closes[batch.seq] = close;

  // Warm-up bars only build history; the market rejects orders decided on
  // them, so stay silent until the scored window starts.
  if (batch.seq < warmupBars) return [];

  const cash = BigInt(batch.account.cash_quote_units);
  const held = batch.account.positions.find((p) => p.symbol === symbol);
  const qty = held ? BigInt(held.qty) : 0n;

  if (qty > 0n) {
    // Holding: keep the peak current, then test the two exits.
    if (entryClose === null) {
      entryClose = close;
      peakClose = close;
    }
    if (peakClose === null || close > peakClose) peakClose = close;
    const armed = peakClose * BPS_DEN >= entryClose * ARM_BPS_NUM;
    const faded = armed && close * BPS_DEN <= peakClose * TRAIL_BPS_NUM;
    const stopped = close * BPS_DEN <= entryClose * STOP_BPS_NUM;
    if (faded || stopped) {
      lastExitSeq = batch.seq;
      entryClose = null;
      peakClose = null;
      return [
        {
          side: 'sell',
          client_id: nextClientId(),
          symbol,
          qty: qty.toString(),
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        },
      ];
    }
    return [];
  }

  // Flat: any entry marker left over from a buy that did not fill is stale.
  entryClose = null;
  peakClose = null;
  if (batch.seq < LOOKBACK_BARS) return [];
  if (batch.seq < lastExitSeq + COOLDOWN_BARS) return [];
  const then = closes[batch.seq - LOOKBACK_BARS];
  if (then === undefined) return [];
  if (close * BPS_DEN < then * ENTER_BPS_NUM) return [];
  if (cash < MIN_NOTIONAL) return [];

  entryClose = close;
  peakClose = close;
  return [
    {
      side: 'buy',
      client_id: nextClientId(),
      symbol,
      notional_quote_units: cash.toString(),
      max_slippage_bps: MAX_SLIPPAGE_BPS,
    },
  ];
}

// --------------------------------------------------------------------- run

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });

lines.on('line', (line) => {
  const trimmed = line.trim();
  if (trimmed === '') return;
  const msg = JSON.parse(trimmed) as Hello | Batch | { type: 'done' };
  if (msg.type === 'hello') {
    const hello = msg as Hello;
    // Trade cbBTC when the universe names it; otherwise fall back to the
    // first symbol rather than assuming the universe order.
    const picked =
      hello.symbols.find((s) => s.symbol === 'CBBTC') ?? hello.symbols[0];
    if (picked) symbol = picked.symbol;
    warmupBars = hello.warmup_bars ?? 0;
    return;
  }
  if (msg.type === 'batch') {
    const batch = msg as Batch;
    reply(batch.seq, decide(batch));
    return;
  }
  if (msg.type === 'done') {
    lines.close();
  }
});
