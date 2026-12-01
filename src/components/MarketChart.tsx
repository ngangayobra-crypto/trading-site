import { useQuery } from '@tanstack/react-query'
import type { Market, PricePoint } from '../types/trading'
import { supabase } from '../lib/supabase'
import { money } from '../utils/format'

interface CandleRow {
  open: number | string
  high: number | string
  low: number | string
  close: number | string
  volume: number | string
  opened_at: string
}

export function MarketChart({ market, compact = false, interval = '1h' }: { market: Market; compact?: boolean; interval?: string }) {
  const candles = useQuery({
    queryKey: ['market-candles', market.id, interval],
    queryFn: async (): Promise<PricePoint[]> => {
      if (!supabase) throw new Error('Supabase is not configured.')
      const { data, error } = await supabase
        .from('market_candles')
        .select('open,high,low,close,volume,opened_at')
        .eq('market_id', market.id)
        .eq('interval', interval)
        .order('opened_at', { ascending: false })
        .limit(500)
      if (error) throw new Error(error.message)
      return ((data ?? []) as CandleRow[]).reverse().map((row) => {
        const date = new Date(row.opened_at)
        return {
          time: date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
          price: Number(row.close),
          open: Number(row.open),
          high: Number(row.high),
          low: Number(row.low),
          close: Number(row.close),
          volume: Number(row.volume),
        }
      })
    },
    staleTime: 0,
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
  })

  if (candles.isLoading) {
    return <div className={compact ? 'chart compact chart-message' : 'chart chart-message'} role="status">Loading {interval} candle data…</div>
  }
  if (candles.error) {
    const error = candles.error as Error & { code?: string }
    const message = error.code === 'PGRST205' || error.message.includes('PGRST205')
      ? 'The candle table is missing from the Supabase API. Apply the market-candles migration and refresh the schema cache.'
      : error.code === '42501' || error.message.toLowerCase().includes('permission denied')
        ? 'Supabase denied candle access. Check the public read policy and table grants for market_candles.'
        : error.message
    return <div className={compact ? 'chart compact chart-message error-text' : 'chart chart-message error-text'} role="alert"><span>Candle data could not be loaded: {message}</span><button className="text-button" type="button" disabled={candles.isFetching} onClick={() => void candles.refetch()}>{candles.isFetching ? 'Retrying…' : 'Retry'}</button></div>
  }
  if (!candles.data?.length) {
    return <div className={compact ? 'chart compact chart-message' : 'chart chart-message'}>No {interval} candle data is available for {market.symbol}.</div>
  }

  const width = 1000
  const height = 360
  const plot = { left: 16, right: 86, top: 14, bottom: 34 }
  const plotWidth = width - plot.left - plot.right
  const plotHeight = height - plot.top - plot.bottom
  const lowest = Math.min(...candles.data.map((point) => point.low))
  const highest = Math.max(...candles.data.map((point) => point.high))
  const spread = Math.max(highest - lowest, Math.abs(highest) * 0.002, 0.000001)
  const minimum = lowest - spread * 0.06
  const maximum = highest + spread * 0.06
  const priceY = (price: number) => plot.top + ((maximum - price) / (maximum - minimum)) * plotHeight
  const slotWidth = plotWidth / candles.data.length
  const bodyWidth = Math.max(2, Math.min(12, slotWidth * 0.62))
  const labelIndices = [...new Set([0, Math.floor((candles.data.length - 1) / 2), candles.data.length - 1])]
  const priceDigits = market.price < 5 ? 4 : 2

  return (
    <div className={compact ? 'chart compact candlestick-chart' : 'chart candlestick-chart'}>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={`${market.symbol} ${interval} candlestick chart`}>
        {Array.from({ length: 5 }, (_, index) => {
          const value = maximum - ((maximum - minimum) * index) / 4
          const y = plot.top + (plotHeight * index) / 4
          return <g key={index} aria-hidden="true"><line x1={plot.left} x2={width - plot.right} y1={y} y2={y} /><text x={width - plot.right + 8} y={y + 4}>{money(value, priceDigits)}</text></g>
        })}
        {candles.data.map((point, index) => {
          const x = plot.left + slotWidth * (index + 0.5)
          const openY = priceY(point.open)
          const closeY = priceY(point.close)
          const color = point.close >= point.open ? '#3ddc97' : '#ff6961'
          const title = `${point.time} | O ${money(point.open, priceDigits)} H ${money(point.high, priceDigits)} L ${money(point.low, priceDigits)} C ${money(point.close, priceDigits)} | Vol ${point.volume.toLocaleString()}`
          return (
            <g key={`${point.time}-${index}`}>
              <title>{title}</title>
              <line className="candle-wick" x1={x} x2={x} y1={priceY(point.high)} y2={priceY(point.low)} stroke={color} />
              <rect x={x - bodyWidth / 2} y={Math.min(openY, closeY)} width={bodyWidth} height={Math.max(1.5, Math.abs(closeY - openY))} fill={color} />
            </g>
          )
        })}
        {labelIndices.map((index) => {
          const x = plot.left + slotWidth * (index + 0.5)
          return <text className="candle-time" key={index} x={x} y={height - 8} textAnchor={index === 0 ? 'start' : index === candles.data.length - 1 ? 'end' : 'middle'}>{candles.data[index].time}</text>
        })}
      </svg>
    </div>
  )
}
