import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { MarketChart } from '../components/MarketChart'
import { OrderTicket } from '../components/OrderTicket'
import { Change, EmptyState, Panel, SectionHeader, StatusPill } from '../components/Primitives'
import { useTrading } from '../services/trading-context'
import { compact, money } from '../utils/format'

export function AssetPage() {
  const { symbol } = useParams()
  const { markets, marketsLoading, marketError, refreshMarkets } = useTrading()
  const [interval, setInterval] = useState('1h')
  const market = markets.find((item) => item.symbol.toLowerCase() === symbol?.toLowerCase())

  if (!market) {
    return <div className="page"><Panel><EmptyState title={marketsLoading ? 'Loading market' : 'Market not found'} body={marketsLoading ? 'Fetching this market from Supabase.' : marketError ?? 'This market is unavailable or may have been archived.'} /><div className="empty-actions">{!marketsLoading && marketError && <button className="primary" type="button" onClick={() => void refreshMarkets()}>Retry</button>}<Link className="primary-link" to="/app/markets">Browse markets</Link></div></Panel></div>
  }

  return (
    <div className="page">
      <div className="asset-header">
        <div><Link to="/app/markets">Markets</Link><h1>{market.symbol} <span>{market.name}</span></h1></div>
        <div><strong>{money(market.price, market.price < 5 ? 4 : 2)}</strong><Change value={market.change} percentValue={market.changePercent} /></div>
      </div>
      <section className="workspace-grid">
        <Panel className="wide">
          <SectionHeader title="Price Chart" action={<div className="range-tabs">{['1m', '5m', '15m', '1h', '4h', '1d', '1w', '1M'].map((item) => <button className={interval === item ? 'active' : ''} key={item} type="button" onClick={() => setInterval(item)}>{item}</button>)}</div>} />
          <MarketChart market={market} interval={interval} />
        </Panel>
        <Panel>
          <SectionHeader title="Order Ticket" />
          {market.isTradable ? <OrderTicket market={market} /> : <EmptyState title="View only" body="This market is not enabled for paper trading." />}
        </Panel>
        <Panel>
          <SectionHeader title="Market Information" action={<StatusPill>{market.dataMode}</StatusPill>} />
          <dl className="info-grid">
            <div><dt>Previous close</dt><dd>{money(market.previousClose)}</dd></div>
            <div><dt>Day range</dt><dd>{money(market.dayLow)} - {money(market.dayHigh)}</dd></div>
            <div><dt>52-week range</dt><dd>{money(market.yearLow)} - {money(market.yearHigh)}</dd></div>
            <div><dt>Volume</dt><dd>{market.volume ? compact(market.volume) : 'N/A'}</dd></div>
            <div><dt>Trading</dt><dd>{market.isTradable ? 'Available' : 'View only'}</dd></div>
          </dl>
        </Panel>
      </section>
    </div>
  )
}
