import test from 'node:test'
import assert from 'node:assert/strict'
import { BarsState, PROTOCOL } from '../vendor/makefun-bars.ts'
import { signal, strategy, weight } from '../main.ts'

const symbols = [...'ABCDEFG']
const hello = {
  type: 'hello', protocol: PROTOCOL, seed: '1', bar_interval: '1h', latency_bars: 1,
  symbols: symbols.map(symbol => ({ symbol, qty_scale: 6, price_scale: 0, mint: symbol })),
  capital: { quote: 'USDC', quote_scale: 6, quote_units: '10000000000' },
  caps: { max_orders_per_bar: 16, max_open_positions: 10, max_weight_bps: 2500 },
  fees: { min_notional_quote_units: '1000000', fee_bps: 10, slippage_bps: 5 },
}
const holding = (symbol, qty = '18000000', cost = '1800000000') =>
  ({ symbol, qty, cost_quote_units: cost })

function replay(warmup = 0, caps = {}) {
  const state = new BarsState({ ...hello, warmup_bars: warmup, caps: { ...hello.caps, ...caps } })
  const bot = strategy()
  return (prices, positions = [], cash = '10000000000', equity = '10000000000', fills = []) => {
    const seq = state.seq + 1
    const t = 3600000 * (seq + 1)
    const bars = prices.flatMap((p, i) => p ? [{
      symbol: symbols[i], c: String(p), t, c_depth: ['1000000000000'],
    }] : [])
    const account = { positions, cash_quote_units: cash, equity_quote_units: equity }
    const batch = { type: 'batch', seq, t, bars, fills, account }
    state.applyBatch(batch)
    return state.toOrders(bot.onBatch(state, batch))
  }
}

test('12-hour return, RSI and volatility scaling', () => {
  const up = signal(Array.from({ length: 13 }, (_, i) => 100 + i))
  assert.ok(Math.abs(up.momentum - 0.12) < 1e-10 && up.trend > 0)
  assert.equal(up.rsi, 100)
  assert.equal(weight(up), 1800n)
  assert.equal(weight({ ...up, rsi: 22 }), 2000n)
  assert.equal(weight({ ...up, rsi: 22, trend: -0.02 }), 1800n)
  assert.equal(weight({ ...up, vol: 0.03 }), 900n)
})

test('warmup builds history and ranking skips missing bars', () => {
  const step = replay(12)
  const prices = i => symbols.map((_, j) => 1000 + i * (j + 1))
  for (let i = 0; i < 12; i++) assert.deepEqual(step(prices(i)), [])
  const orders = step(prices(12).slice(0, 6))
  assert.deepEqual(orders.map(o => o.symbol), [...'FEDC'])
  assert.ok(orders.every(o => o.notional_quote_units === '1800000000'))
})

test('cash, weight, order and minimum notional limits', () => {
  const step = replay(0, { max_weight_bps: 200, max_orders_per_bar: 2 })
  const flat = symbols.map(() => 100)
  step(flat)
  step(flat)
  const orders = step(flat, [], '250000000')
  assert.deepEqual(orders.map(o => o.notional_quote_units), ['200000000', '50000000'])
  assert.deepEqual(step(flat, [], '999999'), [])
})

test('flat 72-hour replay gets four entries and four exits', () => {
  const step = replay()
  const held = new Map()
  let count = 0
  for (let h = 0; h < 72; h++) {
    for (const o of step(symbols.map(() => 100), [...held.values()])) {
      if (o.side === 'buy') held.set(o.symbol, holding(o.symbol, '3000000', o.notional_quote_units))
      else assert.ok(held.delete(o.symbol))
      count++
    }
  }
  assert.equal(count, 8)
  assert.equal(held.size, 0)
})

test('6% cost stop overrides positive momentum and a filled exit blocks reentry', () => {
  const step = replay(12)
  for (let i = 0; i < 12; i++) step([82 + i])
  const orders = step([94], [holding('A', '10000000', '1000000000')])
  assert.deepEqual(orders.map(o => [o.side, o.qty]), [['sell', '10000000']])
  assert.deepEqual(step([95], [], undefined, undefined,
    [{ symbol: 'A', side: 'sell', status: 'filled' }]), [])
  for (let i = 96; i < 100; i++) assert.deepEqual(step([i]), [])
  assert.equal(step([100])[0].side, 'buy')
})

test('trend reversal exits above cost and portfolio halt persists through recovery', () => {
  const step = replay(12)
  for (let i = 0; i < 12; i++) step([120 - i])
  assert.equal(step([108], [holding('A')])[0].side, 'sell')
  assert.deepEqual(step([109], [], '8200000000', '8200000000'), [])
  for (let i = 110; i < 130; i++) assert.deepEqual(step([i]), [])
})

test('end reduction uses scored hours and longer replays resume', () => {
  const step = replay(15)
  for (let i = 0; i < 85; i++) step([100 + i])
  assert.equal(step([185], [holding('A')])[0].side, 'sell')
  assert.deepEqual(step([186], [holding("A")]), [])
  assert.equal(step([187])[0].side, 'buy')
})

test('rotation ignores a 30 bps momentum lead but acts on 50 bps', () => {
  function rotate(challenger) {
    const step = replay(12)
    for (let i = 0; i < 12; i++) step(Array(5).fill(1000))
    const held = [...'ABCD'].map(symbol => holding(symbol, '1800000'))
    const orders = step([1060, 1050, 1040, 1030, challenger], held, '2476000000')
    return orders.map(o => [o.side, o.symbol])
  }
  assert.deepEqual(rotate(1033), [])
  assert.deepEqual(rotate(1035), [['sell', 'D'], ['buy', 'E']])
})
