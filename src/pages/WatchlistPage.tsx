import { useState } from 'react'
import { Star } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Change, EmptyState, Panel, SectionHeader } from '../components/Primitives'
import { useTrading } from '../services/trading-context'
import { money } from '../utils/format'

export function WatchlistPage() {
  const { markets, toggleWatchlist, watchlistMarketIds, marketsLoading } = useTrading()
  const [busyMarket, setBusyMarket] = useState('')
  const [error, setError] = useState('')

  async function toggle(marketId: string) {
    setBusyMarket(marketId)
    setError('')
    try {
      await toggleWatchlist(marketId)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update your watchlist.')
    } finally {
      setBusyMarket('')
    }
  }

  const watched = markets.filter((market) => watchlistMarketIds.includes(market.id))

  return (
    <div className="page">
      <Panel>
        <SectionHeader title="Watchlist" />
        {error && <p className="form-error page-error" role="alert">{error}</p>}
        {watched.length === 0 && <EmptyState title={marketsLoading ? 'Loading watchlist' : 'Your watchlist is empty'} body={marketsLoading ? 'Fetching available markets and your saved list.' : 'Use the star beside a market to add it to your saved list.'} />}
        <div className="watch-grid">
          {markets.map((market) => {
            const isWatched = watchlistMarketIds.includes(market.id)
            return (
              <div className="watch-row" key={market.id}>
                <button className={isWatched ? 'watch-toggle selected' : 'watch-toggle'} type="button" aria-label={isWatched ? 'Remove ' + market.symbol + ' from watchlist' : 'Add ' + market.symbol + ' to watchlist'} aria-pressed={isWatched} disabled={busyMarket === market.id} onClick={() => void toggle(market.id)}>
                  <Star size={16} fill={isWatched ? 'currentColor' : 'none'} />
                </button>
                <Link to={'/app/markets/' + market.symbol} className="watch-market">
                  <span><strong>{market.symbol}</strong><small>{market.name}</small></span>
                  <span><strong>{money(market.price, market.price < 5 ? 4 : 2)}</strong><Change value={market.change} percentValue={market.changePercent} /></span>
                </Link>
              </div>
            )
          })}
          {markets.length === 0 && <EmptyState title="No markets available" body="Markets will appear when Supabase returns available data." />}
        </div>
      </Panel>
    </div>
  )
}
