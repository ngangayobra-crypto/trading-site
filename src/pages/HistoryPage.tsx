import { useState } from 'react'
import { EmptyState, Panel, SectionHeader } from '../components/Primitives'
import { useTrading } from '../services/trading-context'
import { dateTime, money, number } from '../utils/format'

export function HistoryPage() {
  const { markets, trades, transactions } = useTrading()
  const [side, setSide] = useState('all')
  const [view, setView] = useState<'transactions' | 'trades'>('transactions')
  const visible = side === 'all' ? trades : trades.filter((trade) => trade.side === side)

  return (
    <div className="page">
      <Panel>
        <SectionHeader title="Account History" action={<div className="history-actions">{view === 'trades' && <select aria-label="Filter trades by side" value={side} onChange={(event) => setSide(event.target.value)}><option value="all">All sides</option><option value="buy">Buy</option><option value="sell">Sell</option></select>}<div className="range-tabs"><button className={view === 'transactions' ? 'active' : ''} type="button" onClick={() => setView('transactions')}>Transactions</button><button className={view === 'trades' ? 'active' : ''} type="button" onClick={() => setView('trades')}>Trades</button></div></div>} />
        {view === 'transactions' && (transactions.length === 0 ? <EmptyState title="No transactions" body="Paper account ledger entries will appear here." /> : (
          <table>
            <thead><tr><th>Timestamp</th><th>Type</th><th>Amount</th><th>Balance after</th><th>Reference</th></tr></thead>
            <tbody>{transactions.map((transaction) => <tr key={transaction.id}><td>{dateTime(transaction.createdAt)}</td><td>{transaction.type.replaceAll('_', ' ')}</td><td className={transaction.amount >= 0 ? 'positive' : 'negative'}>{money(transaction.amount)}</td><td>{money(transaction.balanceAfter)}</td><td>{transaction.tradeId ? transaction.tradeId.slice(0, 8) : '—'}</td></tr>)}</tbody>
          </table>
        ))}
        {view === 'trades' && (visible.length === 0 ? <EmptyState title="No trades" body="Executed paper trades will appear here." /> : (
          <table>
            <thead><tr><th>Timestamp</th><th>Symbol</th><th>Side</th><th>Quantity</th><th>Execution</th><th>Total value</th><th>Realized P&L</th></tr></thead>
            <tbody>{visible.map((trade) => <tr key={trade.id}><td>{dateTime(trade.createdAt)}</td><td>{markets.find((item) => item.id === trade.marketId)?.symbol}</td><td>{trade.side}</td><td>{number(trade.quantity, 6)}</td><td>{money(trade.executionPrice)}</td><td>{money(trade.totalValue)}</td><td className={trade.realizedPnl >= 0 ? 'positive' : 'negative'}>{money(trade.realizedPnl)}</td></tr>)}</tbody>
          </table>
        ))}
      </Panel>
    </div>
  )
}
