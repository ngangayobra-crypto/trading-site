import { useQuery } from '@tanstack/react-query'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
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
    staleTime: 60_000,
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

  return (
    <div className={compact ? 'chart compact' : 'chart'}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={candles.data} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={'fill-' + market.id + '-' + interval} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={market.change >= 0 ? '#3ddc97' : '#ff6961'} stopOpacity={0.24} />
              <stop offset="95%" stopColor={market.change >= 0 ? '#3ddc97' : '#ff6961'} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="#242832" vertical={false} />
          <XAxis dataKey="time" tick={{ fill: '#7d8594', fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={24} />
          <YAxis tick={{ fill: '#7d8594', fontSize: 11 }} tickFormatter={(value) => money(Number(value), 0)} tickLine={false} axisLine={false} domain={['dataMin', 'dataMax']} width={64} />
          <Tooltip
            contentStyle={{ background: '#12151c', border: '1px solid #303642', borderRadius: 6, color: '#edf1f7' }}
            formatter={(value) => [money(Number(value)), 'Close']}
            labelFormatter={(value) => String(value)}
          />
          <Area type="monotone" dataKey="close" stroke={market.change >= 0 ? '#3ddc97' : '#ff6961'} strokeWidth={2} fill={'url(#fill-' + market.id + '-' + interval + ')'} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}
