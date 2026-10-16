import { ArrowRight, BarChart3, CheckCircle2, LineChart, LockKeyhole, ShieldCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { MarketChart } from '../components/MarketChart'
import { Change } from '../components/Primitives'
import { useTrading } from '../services/trading-context'
import { money } from '../utils/format'

export function LandingPage() {
  const { markets, marketsLoading, marketError } = useTrading()
  const heroMarket = markets[0]

  return (
    <div className="landing">
      <header className="landing-nav">
        <Link to="/" className="brand"><span className="brand-mark">R</span><strong>Red Ledger</strong></Link>
        <nav>
          <a href="#markets">Markets</a>
          <a href="#how">How It Works</a>
          <a href="#features">Features</a>
          <a href="#faq">FAQ</a>
        </nav>
        <div>
          <Link to="/login">Log In</Link>
          <Link className="primary-link" to="/signup">Start Trading</Link>
        </div>
      </header>
      <main>
        <section className="landing-hero">
          <div className="hero-copy">
            <span>PAPER TRADING </span>
            <h1>Trade with real market workflows.</h1>
            <p>Build discipline, test orders, manage a portfolio, and learn execution mechanics.</p>
            <div className="hero-actions">
              <Link className="primary-link" to="/signup">Start Trading <ArrowRight size={17} /></Link>
              <Link to="/login">Log In</Link>
            </div>
          </div>
          <div className="terminal-preview" aria-label="Trading interface preview">
            {heroMarket ? <>
              <div className="preview-header">
                <div><strong>{heroMarket.symbol}</strong><span>{heroMarket.name}</span></div>
                <div><strong>{money(heroMarket.price, heroMarket.price < 5 ? 4 : 2)}</strong><Change value={heroMarket.change} percentValue={heroMarket.changePercent} /></div>
              </div>
              <MarketChart market={heroMarket} compact />
              <div className="preview-grid">
                {markets.slice(1, 5).map((market) => (
                  <div key={market.id}>
                    <span>{market.symbol}</span>
                    <strong>{money(market.price, market.price < 5 ? 4 : 2)}</strong>
                    <Change value={market.change} percentValue={market.changePercent} />
                  </div>
                ))}
              </div>
            </> : <div className="empty-state"><strong>{marketsLoading ? 'Loading markets…' : 'Markets are unavailable'}</strong><span>{marketError ?? 'Market prices will appear when the database is available.'}</span></div>}
          </div>
        </section>
        <section id="how" className="content-band three">
          <article><CheckCircle2 /><h2>Open an account</h2><p>Receive a configurable virtual balance and a clean simulated account ledger.</p></article>
          <article><LineChart /><h2>Trade simulated markets</h2><p>Market and limit orders use virtual funds and the platform’s paper-trading rules.</p></article>
          <article><BarChart3 /><h2>Track performance</h2><p>Monitor equity, cash, allocation, realized P&L, and unrealized P&L.</p></article>
        </section>
        <section id="markets" className="market-strip">
          {markets.map((market) => <span key={market.id}>{market.symbol} <strong>{money(market.price, market.price < 5 ? 4 : 2)}</strong></span>)}
          {!markets.length && <span>{marketsLoading ? 'Loading market data…' : marketError ?? 'No markets are currently available.'}</span>}
        </section>
        <section id="features" className="content-band two">
          <article><ShieldCheck /><h2>Simulator safeguards</h2><p>Trading limits, account ownership checks, and audit trails help keep paper activity transparent.</p></article>
          <article><LockKeyhole /><h2>Virtual funds only</h2><p>There are no deposits, withdrawals, brokerage connections, or real-money orders.</p></article>
        </section>
        <section id="faq" className="faq">
          <h2>Frequently asked questions</h2>
          <details open><summary>Is this a real brokerage?</summary><p>No. Red Ledger is a paper-trading simulator. Orders use virtual funds only.</p></details>
          <details><summary>Where does market data come from?</summary><p>Prices and candles come from the configured Supabase markets tables. No external market-data provider is called by this app.</p></details>
        </section>
      </main>
    </div>
  )
}
