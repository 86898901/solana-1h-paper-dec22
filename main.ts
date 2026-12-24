import { BPS, runBars, type BarsState, type Batch, type OrderInput } from './vendor/makefun-bars.ts'

export function signal(prices: number[]) {
  let fast = prices[0], slow = fast
  let gains = 0, losses = 0, squares = 0
  const n = prices.length
  const last = prices[n - 1]
  for (let i = 1; i < n; i++) {
    fast += (prices[i] - fast) * 2 / 7
    slow += (prices[i] - slow) * 2 / 19
    const delta = prices[i] - prices[i - 1]
    if (i >= n - 6) {
      gains += Math.max(delta, 0)
      losses += Math.max(-delta, 0)
    }
    if (i >= n - 12) squares += (delta / prices[i - 1]) ** 2
  }
  return {
    trend: fast / slow - 1,
    momentum: last / prices[Math.max(0, n - 13)] - 1,
    vol: Math.sqrt(squares / Math.max(1, Math.min(12, n - 1))),
    rsi: gains + losses ? 100 * gains / (gains + losses) : 50,
    ready: n >= 13,
  }
}

export function weight(s: ReturnType<typeof signal>) {
  const base = s.rsi < 30 && s.trend > 0 && s.momentum > 0 ? 2000 : 1800
  return BigInt(Math.floor(base * Math.min(1, 0.015 / Math.max(s.vol, 0.001))))
}

const min = (a: bigint, b: bigint) => a < b ? a : b

export function strategy() {
  const history = new Map<string, number[]>()
  const blockedUntil = new Map<string, number>()
  let starters: string[] = []
  let peak = 0n
  let halted = false

  return {
    onBatch(state: BarsState, batch: Batch): OrderInput[] {
      const hour = batch.seq - state.warmupBars
      // Keep the return horizon hourly even when a symbol skips a batch.
      const present = new Set(batch.bars.map(b => b.symbol))
      for (const [symbol, prices] of history) {
        if (!present.has(symbol)) {
          prices.push(prices[prices.length - 1])
          if (prices.length > 72) prices.shift()
        }
      }
      const ranked = []
      for (const bar of batch.bars) {
        if (BigInt(bar.c) === 0n) continue
        const prices = history.get(bar.symbol) ?? []
        prices.push(Number(bar.c))
        if (prices.length > 72) prices.shift()
        history.set(bar.symbol, prices)
        ranked.push({ symbol: bar.symbol, ...signal(prices) })
      }
      if (state.warmingUp || hour === 71) return []
      if (state.equity > peak) peak = state.equity
      if (state.equity * 100n <= peak * 82n) halted = true
      for (const fill of batch.fills) {
        if (fill.status === 'filled' && fill.side === 'sell' && !state.positions.has(fill.symbol))
          blockedUntil.set(fill.symbol, hour + 5)
      }

      ranked.sort((a, b) => b.momentum - a.momentum || (a.symbol < b.symbol ? -1 : Number(a.symbol > b.symbol)))
      const { caps, fees } = state.hello
      const minimum = BigInt(fees.min_notional_quote_units)
      const orders: OrderInput[] = []
      const targets = new Map<string, bigint>()
      // The template specifies 72 scored hours. A longer replay can continue.
      const closing = hour === 70
      if (!halted && !closing) {
        const available = ranked.filter(s => hour >= (blockedUntil.get(s.symbol) ?? 0))
        // Require a clear move to enter. Keep incumbents through minor pullbacks.
        const leaders = available.filter(s => {
          if (!s.ready) return false
          const position = state.positions.get(s.symbol)
          const established = position && position.cost > state.equity / 20n
          return established ? s.trend > 0 && s.momentum > -0.01
            : s.trend > 0.0035 && s.momentum > Math.max(0.02, 2 * s.vol)
        })
        // Use relative momentum as a proxy for edge over the cost of switching.
        const rotationScore = (s: typeof leaders[number]) =>
          s.momentum + (state.positions.has(s.symbol) ? 0.004 : 0)
        leaders.sort((a, b) => rotationScore(b) - rotationScore(a))
        for (const s of leaders.slice(0, 4)) targets.set(s.symbol, weight(s))
        if (!leaders.length && hour >= 2 && hour < 8) {
          if (!starters.length) starters = available.slice(0, 4).map(s => s.symbol)
          for (const s of available) {
            if (starters.includes(s.symbol)) targets.set(s.symbol, 300n)
          }
        }
      }

      let cash = state.cash
      let slots = caps.max_open_positions - state.positions.size
      for (const s of ranked) {
        const p = state.positions.get(s.symbol)
        if (!p) continue
        const value = state.value(s.symbol, p.qty)
        if (value * 100n <= p.cost * 94n) targets.delete(s.symbol)
        const target = state.equity * (targets.get(s.symbol) ?? 0n) / BPS
        if (target && value - target < state.equity / 25n) continue
        const qty = target ? p.qty * (value - target) / value : p.qty
        if (state.value(s.symbol, qty) >= minimum)
          orders.push({ side: 'sell', symbol: s.symbol, qty, max_slippage_bps: 300 })
      }
      for (const [symbol, bps] of targets) {
        const position = state.positions.get(symbol)
        if (!position && slots <= 0) continue
        const value = state.value(symbol, position?.qty ?? 0n)
        const gap = state.equity * bps / BPS - value
        if (position && gap < state.equity / 25n) continue
        const spend = min(min(cash, state.weightRoom(symbol)), gap)
        if (spend < minimum || spend <= 0n) continue
        orders.push({ side: 'buy', symbol, notional_quote_units: spend, max_slippage_bps: 200 })
        cash -= spend
        if (!position) slots--
      }
      return orders.slice(0, caps.max_orders_per_bar)
    },
  }
}

if (import.meta.main) await runBars(strategy())
