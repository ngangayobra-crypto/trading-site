import { useState } from 'react'
import { MarketChart } from '../components/MarketChart'
import { OrderTicket } from '../components/OrderTicket'
import { Change, EmptyState, Panel, SectionHeader } from '../components/Primitives'
import { useTrading } from '../services/trading-context'
import { money } from '../utils/format'

export function TradePage() {
  const { markets, marketsLoading, marketError } = useTrading()
  const [marketId, setMarketId] = useState('')
  const availableMarkets = markets.filter((item) => item.isTradable)
  const market = availableMarkets.find((item) => item.id === marketId) ?? availableMarkets[0]

  if (!market) {
    const title = marketsLoading ? 'Loading markets' : 'No tradable markets'
    const body = marketsLoading ? 'Fetching available markets from Supabase.' : marketError ?? 'There are no markets currently enabled for paper trading.'
    return <div className="page"><Panel><EmptyState title={title} body={body} /></Panel></div>
  }

  return (
    <div className="page">
      <section className="workspace-grid">
        <Panel className="wide">
          <SectionHeader title="Trade" action={<select value={marketId || market.id} onChange={(event) => setMarketId(event.target.value)}>{availableMarkets.map((item) => <option key={item.id} value={item.id}>{item.symbol} - {item.name}</option>)}</select>} />
          <div className="trade-heading"><strong>{money(market.price, market.price < 5 ? 4 : 2)}</strong><Change value={market.change} percentValue={market.changePercent} /></div>
          <MarketChart market={market} />
        </Panel>
        <Panel>
          <SectionHeader title="Order Ticket" />
          <OrderTicket market={market} />
        </Panel>
      </section>
    </div>
  )
}
