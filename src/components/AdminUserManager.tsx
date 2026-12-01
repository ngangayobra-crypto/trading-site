import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EmptyState, Panel, SectionHeader, StatusPill } from './Primitives'
import { supabase } from '../lib/supabase'
import { useTrading } from '../services/trading-context'
import { dateTime, money, number } from '../utils/format'

interface UserRow {
  id: string
  email: string
  display_name: string
  status: 'active' | 'suspended'
  role: 'user' | 'admin'
  created_at: string
}

interface AccountRow { cash: number | string; starting_balance: number | string }
interface PositionRow { id: string; market_id: string; quantity: number | string; average_price: number | string; realized_pnl: number | string }
interface OrderRow { id: string; market_id: string; side: string; order_type: string; quantity: number | string; limit_price: number | string | null; status: string; created_at: string; rejection_reason: string | null }
interface TradeRow { id: string; market_id: string; side: string; quantity: number | string; execution_price: number | string; total_value: number | string; realized_pnl: number | string; created_at: string }
interface TransactionRow { id: string; trade_id: string | null; type: string; amount: number | string; balance_after: number | string; created_at: string }
interface UserData { account: AccountRow; positions: PositionRow[]; orders: OrderRow[]; trades: TradeRow[]; transactions: TransactionRow[] }

function rowNumber(value: number | string | null | undefined) {
  const result = Number(value ?? 0)
  return Number.isFinite(result) ? result : 0
}

function withTimeout<T>(request: PromiseLike<T>, name: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${name} request timed out after 10 seconds.`)), 10_000)
  })
  return Promise.race([Promise.resolve(request), timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

export function AdminUserManager() {
  const { markets } = useTrading()
  const [users, setUsers] = useState<UserRow[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [userData, setUserData] = useState<UserData | null>(null)
  const [listLoading, setListLoading] = useState(true)
  const [dataLoading, setDataLoading] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [role, setRole] = useState<'user' | 'admin'>('user')
  const [status, setStatus] = useState<'active' | 'suspended'>('active')
  const [cash, setCash] = useState('')
  const [positionMarketId, setPositionMarketId] = useState('')
  const [positionQuantity, setPositionQuantity] = useState('')
  const [positionAverage, setPositionAverage] = useState('')
  const [selectedTradeId, setSelectedTradeId] = useState('')
  const [correctionDelta, setCorrectionDelta] = useState('')
  const [reason, setReason] = useState('')
  const dataRequest = useRef(0)
  const user = users.find((item) => item.id === selectedId) ?? null
  const selectedMarket = useMemo(() => markets.find((item) => item.id === positionMarketId), [markets, positionMarketId])

  const loadUsers = useCallback(async (preferId?: string) => {
    if (!supabase) {
      setError('Supabase is not configured.')
      setListLoading(false)
      return
    }
    setListLoading(true)
    try {
      const { data, error: requestError } = await withTimeout(supabase
        .from('profiles')
        .select('id,email,display_name,status,role,created_at')
        .order('created_at', { ascending: false })
        .limit(500), 'User profiles')
      if (requestError) {
        setError(`Could not load user profiles: ${requestError.message}`)
        setUsers([])
      } else {
        const rows = (data ?? []) as UserRow[]
        setUsers(rows)
        setSelectedId((current) => {
          const target = preferId ?? current
          return rows.some((item) => item.id === target) ? target : rows[0]?.id ?? ''
        })
        setError('')
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load user profiles.')
      setUsers([])
    } finally {
      setListLoading(false)
    }
  }, [])

  const loadUserData = useCallback(async (userId: string) => {
    const requestId = ++dataRequest.current
    if (!supabase || !userId) {
      setUserData(null)
      setDataLoading(false)
      return
    }
    setDataLoading(true)
    setError('')
    try {
      const client = supabase
      const results = await withTimeout(Promise.all([
        client.from('accounts').select('cash,starting_balance').eq('user_id', userId).maybeSingle(),
        client.from('positions').select('id,market_id,quantity,average_price,realized_pnl').eq('user_id', userId).order('updated_at', { ascending: false }),
        client.from('orders').select('id,market_id,side,order_type,quantity,limit_price,status,created_at,rejection_reason').eq('user_id', userId).order('created_at', { ascending: false }).limit(100),
        client.from('trades').select('id,market_id,side,quantity,execution_price,total_value,realized_pnl,created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(100),
        client.from('transactions').select('id,trade_id,type,amount,balance_after,created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(100),
      ]), 'User account data')
      if (requestId !== dataRequest.current) return
      const failing = results.find((result) => result.error)
      if (failing?.error) {
        setUserData(null)
        setError(`Could not load this user's paper-trading data: ${failing.error.message}`)
      } else if (!results[0].data) {
        setUserData(null)
        setError('This profile has no paper account. Run the account provisioning repair migration before adjusting it.')
      } else {
        setUserData({
          account: results[0].data as AccountRow,
          positions: (results[1].data ?? []) as PositionRow[],
          orders: (results[2].data ?? []) as OrderRow[],
          trades: (results[3].data ?? []) as TradeRow[],
          transactions: (results[4].data ?? []) as TransactionRow[],
        })
      }
    } catch (cause) {
      if (requestId === dataRequest.current) {
        setUserData(null)
        setError(cause instanceof Error ? cause.message : 'Could not load this user\'s paper-trading data.')
      }
    } finally {
      if (requestId === dataRequest.current) setDataLoading(false)
    }
  }, [])

  useEffect(() => { void loadUsers() }, [loadUsers])

  useEffect(() => {
    if (!user) {
      dataRequest.current += 1
      setUserData(null)
      setDataLoading(false)
      return
    }
    setDisplayName(user.display_name)
    setRole(user.role)
    setStatus(user.status)
    setCash('')
    setReason('')
    setSelectedTradeId('')
    setCorrectionDelta('')
    setPositionQuantity('')
    setPositionAverage('')
    void loadUserData(user.id)
  }, [user, loadUserData])

  useEffect(() => {
    if (!positionMarketId && markets[0]) setPositionMarketId(markets[0].id)
  }, [positionMarketId, markets])

  async function runAction(key: string, operation: () => Promise<{ error: { message: string } | null } | void>, success: string, refreshUsers = false) {
    if (!user) return
    setBusy(key)
    setError('')
    setMessage('')
    try {
      const result = await withTimeout(operation(), 'Admin action')
      if (result && 'error' in result && result.error) throw new Error(result.error.message)
      if (refreshUsers) await loadUsers(user.id)
      else await loadUserData(user.id)
      setMessage(success)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The administrator action failed.')
    } finally {
      setBusy('')
    }
  }

  function checkReason() {
    if (reason.trim().length < 3 || reason.trim().length > 500) {
      setError('Enter an audit reason between 3 and 500 characters.')
      return false
    }
    return true
  }

  async function updateProfile() {
    if (!supabase || !user || !checkReason()) return
    const client = supabase
    await runAction('profile', async () => {
      const result = await client.rpc('admin_update_user_profile', {
        p_user_id: user.id,
        p_display_name: displayName.trim(),
        p_status: status,
        p_role: role,
      })
      return result
    }, 'Profile and access status updated.', true)
  }

  async function setCashBalance() {
    if (!supabase || !user || !checkReason()) return
    const client = supabase
    const value = Number(cash)
    if (!Number.isFinite(value) || value < 0) {
      setError('Enter a virtual cash balance of zero or more.')
      return
    }
    await runAction('cash', async () => client.rpc('admin_set_user_cash', { p_user_id: user.id, p_cash: value, p_reason: reason.trim() }), 'Virtual cash balance updated.')
  }

  async function setPosition() {
    if (!supabase || !user || !selectedMarket || !checkReason()) return
    const client = supabase
    const quantity = Number(positionQuantity)
    const averagePrice = Number(positionAverage || selectedMarket.price)
    if (!Number.isFinite(quantity) || quantity < 0 || !Number.isFinite(averagePrice) || averagePrice < 0 || (quantity > 0 && averagePrice === 0)) {
      setError('Enter a non-negative quantity and a positive average price for an open position. Set quantity to zero to remove it.')
      return
    }
    await runAction('position', async () => client.rpc('admin_set_user_position', {
      p_user_id: user.id,
      p_market_id: selectedMarket.id,
      p_quantity: quantity,
      p_average_price: averagePrice,
      p_reason: reason.trim(),
    }), quantity === 0 ? 'Position removed.' : 'Position updated. Virtual cash was left unchanged.')
  }

  async function cancelOrder(orderId: string) {
    if (!supabase || !checkReason()) return
    const client = supabase
    await runAction(`order-${orderId}`, async () => client.rpc('admin_cancel_order', { p_order_id: orderId, p_reason: reason.trim() }), 'Open paper order cancelled.')
  }

  async function correctTrade() {
    if (!supabase || !user || !selectedTradeId || !checkReason()) return
    const client = supabase
    const delta = Number(correctionDelta)
    if (!Number.isFinite(delta) || delta === 0) {
      setError('Enter a non-zero cash correction. Use a negative amount to subtract virtual cash.')
      return
    }
    await runAction('trade', async () => client.rpc('admin_correct_trade_cash', {
      p_trade_id: selectedTradeId,
      p_amount_delta: delta,
      p_reason: reason.trim(),
    }), 'A cash correction was appended to the transaction ledger. The original trade remains unchanged.')
  }

  return (
    <Panel>
      <SectionHeader title="User Paper Accounts" action={<button className="text-button" type="button" disabled={listLoading} onClick={() => void loadUsers()}>{listLoading ? 'Loading…' : 'Refresh users'}</button>} />
      <div className="admin-section-body">
        {error && <div className="page-error form-error" role="alert">{error}</div>}
        {message && <div className="admin-success form-success" role="status">{message}</div>}
        {listLoading ? <EmptyState title="Loading users" body="Reading admin-visible profiles from Supabase." /> : users.length === 0 ? <EmptyState title="No profiles available" body={error || 'No public.profiles rows were returned.'} /> : <>
          <div className="admin-user-picker">
            <label>Select user
              <select value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
                {users.map((item) => <option key={item.id} value={item.id}>{item.display_name} · {item.email}</option>)}
              </select>
            </label>
            {user && <div className="admin-user-meta"><span>{user.email}</span><span>Joined {dateTime(user.created_at)}</span><StatusPill tone={user.status === 'active' ? 'green' : 'red'}>{user.status}</StatusPill><StatusPill>{user.role}</StatusPill></div>}
          </div>
          {user && <label className="admin-audit-reason">Audit reason for the next change<input maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Enter why this administrator change is needed" /></label>}
          {dataLoading ? <EmptyState title="Loading account data" body="Fetching this user's account, positions, orders, trades, and transactions." /> : userData && user ? <>
            <div className="admin-user-columns">
              <section className="admin-control-card">
                <h3>Profile and access</h3>
                <label>Display name<input maxLength={80} value={displayName} onChange={(event) => setDisplayName(event.target.value)} /></label>
                <div className="simulation-probabilities">
                  <label>Account status<select value={status} onChange={(event) => setStatus(event.target.value as UserRow['status'])}><option value="active">Active</option><option value="suspended">Suspended</option></select></label>
                  <label>Role<select value={role} onChange={(event) => setRole(event.target.value as UserRow['role'])}><option value="user">User</option><option value="admin">Admin</option></select></label>
                </div>
                <p className="form-note">Suspended accounts cannot submit paper orders. Email remains managed by Supabase Auth.</p>
                <button className="secondary" type="button" disabled={Boolean(busy) || !displayName.trim()} onClick={() => void updateProfile()}>{busy === 'profile' ? 'Saving…' : 'Save profile and access'}</button>
              </section>
              <section className="admin-control-card">
                <h3>Virtual cash</h3>
                <p className="form-note">Current cash: <strong>{money(rowNumber(userData.account.cash))}</strong> · Starting balance: {money(rowNumber(userData.account.starting_balance))}</p>
                <label>Set cash balance<input type="number" min="0" step="0.01" value={cash} onChange={(event) => setCash(event.target.value)} placeholder={String(rowNumber(userData.account.cash))} /></label>
                <button className="secondary" type="button" disabled={Boolean(busy) || cash === ''} onClick={() => void setCashBalance()}>{busy === 'cash' ? 'Saving…' : 'Set virtual cash'}</button>
              </section>
              <section className="admin-control-card">
                <h3>Position adjustment</h3>
                <label>Market<select value={positionMarketId} onChange={(event) => setPositionMarketId(event.target.value)}>{markets.map((item) => <option key={item.id} value={item.id}>{item.symbol} · {item.name}</option>)}</select></label>
                <div className="simulation-probabilities">
                  <label>Quantity<input type="number" min="0" step="0.00000001" value={positionQuantity} onChange={(event) => setPositionQuantity(event.target.value)} placeholder="0 removes the position" /></label>
                  <label>Average price<input type="number" min="0" step="0.00000001" value={positionAverage} onChange={(event) => setPositionAverage(event.target.value)} placeholder={selectedMarket ? String(selectedMarket.price) : 'Average price'} /></label>
                </div>
                <p className="form-note">This changes the paper position and audit log. It does not alter the user's cash balance.</p>
                <button className="secondary" type="button" disabled={Boolean(busy) || !positionMarketId || positionQuantity === ''} onClick={() => void setPosition()}>{busy === 'position' ? 'Saving…' : 'Save position'}</button>
              </section>
              <section className="admin-control-card">
                <h3>Trade ledger correction</h3>
                <p className="form-note">Trade rows stay immutable. This appends a cash transaction linked to the selected trade.</p>
                <label>Trade<select value={selectedTradeId} onChange={(event) => setSelectedTradeId(event.target.value)}><option value="">Select a trade</option>{userData.trades.map((trade) => <option key={trade.id} value={trade.id}>{dateTime(trade.created_at)} · {trade.side.toUpperCase()} {number(rowNumber(trade.quantity), 6)} · {money(rowNumber(trade.total_value))}</option>)}</select></label>
                <label>Cash change (+ or −)<input type="number" step="0.01" value={correctionDelta} onChange={(event) => setCorrectionDelta(event.target.value)} placeholder="Positive adds cash; negative subtracts" /></label>
                <button className="secondary" type="button" disabled={Boolean(busy) || !selectedTradeId || correctionDelta === ''} onClick={() => void correctTrade()}>{busy === 'trade' ? 'Saving…' : 'Append cash correction'}</button>
              </section>
            </div>
            <section className="admin-data-section"><h3>Positions</h3>{userData.positions.length === 0 ? <p className="empty-inline">No positions.</p> : <table><thead><tr><th>Market</th><th>Quantity</th><th>Average price</th><th>Realized P&amp;L</th></tr></thead><tbody>{userData.positions.map((position) => { const market = markets.find((item) => item.id === position.market_id); return <tr key={position.id}><td>{market?.symbol ?? position.market_id}</td><td>{number(rowNumber(position.quantity), 8)}</td><td>{money(rowNumber(position.average_price), market && market.price < 5 ? 4 : 2)}</td><td>{money(rowNumber(position.realized_pnl))}</td></tr> })}</tbody></table>}</section>
            <section className="admin-data-section"><h3>Orders <small>Latest 100</small></h3>{userData.orders.length === 0 ? <p className="empty-inline">No orders.</p> : <table><thead><tr><th>Created</th><th>Market</th><th>Side / type</th><th>Quantity</th><th>Status</th><th>Action</th></tr></thead><tbody>{userData.orders.map((order) => { const market = markets.find((item) => item.id === order.market_id); const cancellable = order.status === 'open' || order.status === 'pending'; return <tr key={order.id}><td>{dateTime(order.created_at)}</td><td>{market?.symbol ?? order.market_id}</td><td>{order.side.toUpperCase()} / {order.order_type}</td><td>{number(rowNumber(order.quantity), 6)}</td><td><StatusPill tone={order.status === 'filled' ? 'green' : order.status === 'rejected' ? 'red' : 'neutral'}>{order.status}</StatusPill>{order.rejection_reason && <small>{order.rejection_reason}</small>}</td><td>{cancellable ? <button className="text-button" type="button" disabled={Boolean(busy)} onClick={() => void cancelOrder(order.id)}>{busy === `order-${order.id}` ? 'Cancelling…' : 'Cancel'}</button> : '—'}</td></tr> })}</tbody></table>}</section>
            <section className="admin-data-section"><h3>Trade history <small>Latest 100 · read only</small></h3>{userData.trades.length === 0 ? <p className="empty-inline">No completed trades.</p> : <table><thead><tr><th>Created</th><th>Market</th><th>Side</th><th>Quantity</th><th>Execution price</th><th>Total value</th><th>Realized P&amp;L</th></tr></thead><tbody>{userData.trades.map((trade) => { const market = markets.find((item) => item.id === trade.market_id); return <tr key={trade.id}><td>{dateTime(trade.created_at)}</td><td>{market?.symbol ?? trade.market_id}</td><td>{trade.side.toUpperCase()}</td><td>{number(rowNumber(trade.quantity), 6)}</td><td>{money(rowNumber(trade.execution_price), market && market.price < 5 ? 4 : 2)}</td><td>{money(rowNumber(trade.total_value))}</td><td>{money(rowNumber(trade.realized_pnl))}</td></tr> })}</tbody></table>}</section>
            <section className="admin-data-section"><h3>Transaction history <small>Latest 100</small></h3>{userData.transactions.length === 0 ? <p className="empty-inline">No transactions.</p> : <table><thead><tr><th>Created</th><th>Type</th><th>Trade</th><th>Change</th><th>Balance after</th></tr></thead><tbody>{userData.transactions.map((transaction) => <tr key={transaction.id}><td>{dateTime(transaction.created_at)}</td><td>{transaction.type}</td><td>{transaction.trade_id ? transaction.trade_id.slice(0, 8) : '—'}</td><td>{money(rowNumber(transaction.amount))}</td><td>{money(rowNumber(transaction.balance_after))}</td></tr>)}</tbody></table>}</section>
          </> : !error && <EmptyState title="Account data unavailable" body="Select a user or retry the profile request." />}
        </>}
      </div>
    </Panel>
  )
}
