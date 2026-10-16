import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import type { AuditLog, Market, Notification, Order, PlatformSettings, Position, Trade, Transaction, UserProfile } from '../types/trading'
import { portfolioMetrics, type TradingState } from './trading-engine'

interface AdminSummary {
  users: number
  virtualCash: number
  trades: number
  positions: number
  orders: number
  activity: Array<{ day: string; trades: number; volume: number }>
}

interface AccountData {
  user: UserProfile
  account: TradingState['account']
  positions: Position[]
  orders: Order[]
  trades: Trade[]
  transactions: Transaction[]
  notifications: Notification[]
  auditLogs: AuditLog[]
  watchlistId: string | null
  watchlistMarketIds: string[]
  settings: PlatformSettings
  adminSummary: AdminSummary | null
  warnings: string[]
}

interface TradingContextValue extends TradingState {
  session: UserProfile | null
  isAuthenticated: boolean
  loading: boolean
  marketsLoading: boolean
  dataError: string | null
  marketError: string | null
  notifications: Notification[]
  transactions: Transaction[]
  auditLogs: AuditLog[]
  watchlistId: string | null
  watchlistMarketIds: string[]
  adminSummary: AdminSummary | null
  metrics: ReturnType<typeof portfolioMetrics>
  login: (email: string, password: string) => Promise<void>
  signup: (email: string, password: string, displayName: string) => Promise<boolean>
  logout: () => Promise<void>
  submitVirtualOrder: (request: { marketId: string; side: 'buy' | 'sell'; orderType: 'market' | 'limit'; quantity: number; limitPrice?: number }) => Promise<string>
  cancelVirtualOrder: (orderId: string) => Promise<void>
  toggleWatchlist: (marketId: string) => Promise<void>
  refreshData: () => Promise<void>
  refreshMarkets: () => Promise<void>
  markAllNotificationsRead: () => Promise<void>
}

const emptyUser: UserProfile = {
  id: '',
  email: '',
  displayName: '',
  role: 'user',
  status: 'active',
  createdAt: '',
  startingVirtualBalance: 0,
}

const defaultSettings: PlatformSettings = {
  platformName: 'Red Ledger',
  defaultStartingBalance: 100_000,
  minimumOrderValue: 10,
  maximumOrderValue: 50_000,
  maximumPositionValue: 75_000,
  tradingFeeRate: 0.0005,
  slippageRate: 0.0008,
  registrationEnabled: true,
  maintenanceMode: false,
}

const initialState: TradingState = {
  user: emptyUser,
  account: { userId: '', cash: 0, startingBalance: 0 },
  markets: [],
  positions: [],
  orders: [],
  trades: [],
  settings: defaultSettings,
}

const TradingContext = createContext<TradingContextValue | null>(null)

function numberValue(value: unknown, fallback = 0) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

function displayError(error: unknown) {
  const details = typeof error === 'object' && error !== null
    ? error as { message?: unknown; code?: unknown }
    : null
  const message = error instanceof Error
    ? error.message
    : typeof details?.message === 'string'
      ? details.message
      : String(error)
  const code = String(details?.code ?? '')
  if (message.includes('Failed to fetch') || message.includes('fetch failed')) {
    return 'Could not reach Supabase. Check the project URL, network access, and Supabase project status.'
  }
  if (code === 'PGRST202' || message.includes('PGRST202')) {
    return 'Supabase could not find this RPC or its parameter signature (PGRST202). Apply the paper-trading migration and confirm the RPC argument names.'
  }
  if (code === 'PGRST205' || message.includes('PGRST205') || message.includes('does not exist') || message.includes('schema cache')) {
    return 'Supabase could not find a required table or column in its API schema. Apply the matching migration and refresh the Supabase schema cache.'
  }
  if (code === '42501' || message.toLowerCase().includes('permission denied') || message.toLowerCase().includes('row-level security')) {
    return 'Supabase denied this request. Check the signed-in user’s RLS policy and table grants for this resource.'
  }
  return code ? message + ' (' + code + ')' : message
}

function checkResult<T>(name: string, result: { data: T | null; error: { message: string } | null }) {
  if (result.error) throw new Error(name + ': ' + displayError(result.error))
  return result.data
}

interface ReadResult<T> {
  data: T | null
  error: { message: string; code?: string; details?: string; hint?: string } | null
  count?: number | null
}

function withRequestTimeout<T>(request: PromiseLike<T>, name: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(name + ' request timed out after 10 seconds.')), 10_000)
  })
  return Promise.race([Promise.resolve(request), timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

async function readOptional<T>(
  name: string,
  request: PromiseLike<ReadResult<T>>,
  fallback: T,
  warnings: string[],
): Promise<ReadResult<T>> {
  try {
    const result = await withRequestTimeout(request, name)
    if (result.error) {
      warnings.push(name + ': ' + displayError(result.error))
      return { data: fallback, error: null, count: null }
    }
    return result
  } catch (error) {
    warnings.push(name + ': ' + displayError(error))
    return { data: fallback, error: null, count: null }
  }
}

function mapMarket(row: Record<string, unknown>): Market {
  const price = numberValue(row.current_price)
  const previousClose = numberValue(row.previous_close)
  const change = price - previousClose
  return {
    id: String(row.id),
    symbol: String(row.symbol),
    name: String(row.name),
    category: row.category as Market['category'],
    price,
    previousClose,
    change,
    changePercent: previousClose ? (change / previousClose) * 100 : 0,
    volume: numberValue(row.volume),
    dayLow: numberValue(row.day_low),
    dayHigh: numberValue(row.day_high),
    yearLow: numberValue(row.year_low),
    yearHigh: numberValue(row.year_high),
    isTradable: Boolean(row.is_tradable) && !Boolean(row.is_archived),
    dataMode: row.data_mode as Market['dataMode'],
  }
}

function mapSettings(value: Record<string, unknown> | null | undefined): PlatformSettings {
  if (!value) return defaultSettings
  return {
    platformName: String(value.platformName ?? defaultSettings.platformName),
    defaultStartingBalance: numberValue(value.defaultStartingBalance, defaultSettings.defaultStartingBalance),
    minimumOrderValue: numberValue(value.minimumOrderValue, defaultSettings.minimumOrderValue),
    maximumOrderValue: numberValue(value.maximumOrderValue, defaultSettings.maximumOrderValue),
    maximumPositionValue: numberValue(value.maximumPositionValue, defaultSettings.maximumPositionValue),
    tradingFeeRate: numberValue(value.tradingFeeRate, defaultSettings.tradingFeeRate),
    slippageRate: numberValue(value.slippageRate, defaultSettings.slippageRate),
    registrationEnabled: value.registrationEnabled !== false,
    maintenanceMode: value.maintenanceMode === true,
  }
}

async function loadAccountData(userId: string): Promise<AccountData> {
  if (!supabase) throw new Error('Supabase is not configured.')

  const coreResults = await Promise.all([
    withRequestTimeout(supabase.from('profiles').select('id,email,display_name,avatar_url,status,role,starting_virtual_balance,created_at').eq('id', userId).maybeSingle(), 'Profile'),
    withRequestTimeout(supabase.from('accounts').select('user_id,cash,starting_balance').eq('user_id', userId).maybeSingle(), 'Paper account'),
  ])

  const profileRow = checkResult('Profile', coreResults[0])
  const accountRow = checkResult('Paper account', coreResults[1])

  if (!profileRow) throw new Error('Profile: this Supabase user has no public.profiles row. Apply the auth provisioning migration and check the signup trigger.')
  if (!accountRow) throw new Error('Paper account: no account row exists for this user. Apply the auth provisioning migration.')

  const warnings: string[] = []
  const optionalResults = await Promise.all([
    readOptional('Positions', supabase.from('positions').select('id,user_id,market_id,quantity,average_price,realized_pnl,updated_at').eq('user_id', userId).order('updated_at', { ascending: false }), [], warnings),
    readOptional('Orders', supabase.from('orders').select('id,user_id,market_id,side,order_type,quantity,limit_price,status,created_at,filled_at,average_fill_price,rejection_reason').eq('user_id', userId).order('created_at', { ascending: false }).limit(200), [], warnings),
    readOptional('Trade history', supabase.from('trades').select('id,order_id,user_id,market_id,side,quantity,execution_price,total_value,realized_pnl,created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(500), [], warnings),
    readOptional('Transactions', supabase.from('transactions').select('id,user_id,trade_id,type,amount,balance_after,created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(500), [], warnings),
    readOptional('Notifications', supabase.from('notifications').select('id,title,body,read_at,created_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(100), [], warnings),
    readOptional('Watchlist', supabase.from('watchlists').select('id,name').eq('user_id', userId).order('created_at', { ascending: true }).limit(1).maybeSingle(), null, warnings),
    readOptional('Platform settings', supabase.from('platform_settings').select('value').eq('key', 'trading').maybeSingle(), null, warnings),
  ])
  const positionRows = optionalResults[0].data ?? []
  const orderRows = optionalResults[1].data ?? []
  const tradeRows = optionalResults[2].data ?? []
  const transactionRows = optionalResults[3].data ?? []
  const notificationRows = optionalResults[4].data ?? []
  const watchlistRow = optionalResults[5].data
  const settingsRow = optionalResults[6].data

  const profile = profileRow as Record<string, unknown>
  const account = accountRow as Record<string, unknown>
  const profileData: UserProfile = {
    id: String(profile.id),
    email: String(profile.email),
    displayName: String(profile.display_name),
    avatar: profile.avatar_url ? String(profile.avatar_url) : undefined,
    role: profile.role as UserProfile['role'],
    status: profile.status as UserProfile['status'],
    createdAt: String(profile.created_at),
    startingVirtualBalance: numberValue(profile.starting_virtual_balance),
  }

  const watchlistId = watchlistRow ? String((watchlistRow as Record<string, unknown>).id) : null
  const watchlistItemsResult = watchlistId
    ? await readOptional('Watchlist items', supabase.from('watchlist_items').select('market_id').eq('watchlist_id', watchlistId).order('sort_order', { ascending: true }), [], warnings)
    : { data: [], error: null }
  const watchlistItems = watchlistItemsResult.data ?? []

  let auditLogs: AuditLog[] = []
  let adminSummary: AdminSummary | null = null
  if (profileData.role === 'admin') {
    const adminResults = await Promise.all([
      readOptional('Admin users', supabase.from('profiles').select('id', { count: 'exact', head: true }), null, warnings),
      readOptional('Admin accounts', supabase.from('accounts').select('cash'), [], warnings),
      readOptional('Admin trades', supabase.from('trades').select('created_at,total_value', { count: 'exact' }).order('created_at', { ascending: false }).limit(1000), [], warnings),
      readOptional('Admin positions', supabase.from('positions').select('id', { count: 'exact', head: true }), null, warnings),
      readOptional('Admin orders', supabase.from('orders').select('id', { count: 'exact', head: true }), null, warnings),
      readOptional('Admin audit log', supabase.from('admin_audit_logs').select('id,action,actor_id,target_table,target_id,created_at').order('created_at', { ascending: false }).limit(100), [], warnings),
    ])
    const usersResult = adminResults[0]
    const cashRows = adminResults[1].data ?? []
    const adminTrades = adminResults[2].data ?? []
    const positionsResult = adminResults[3]
    const ordersResult = adminResults[4]
    const auditRows = adminResults[5].data ?? []

    const days = Array.from({ length: 7 }, (_, index) => {
      const day = new Date()
      day.setDate(day.getDate() - (6 - index))
      return day
    })
    const activity = days.map((day) => {
      const key = day.toLocaleDateString(undefined, { weekday: 'short' })
      const dateKey = day.toDateString()
      const sameDay = adminTrades.filter((trade) => new Date(String(trade.created_at)).toDateString() === dateKey)
      return { day: key, trades: sameDay.length, volume: sameDay.reduce((sum, trade) => sum + numberValue(trade.total_value), 0) }
    })
    adminSummary = {
      users: usersResult.count ?? 0,
      virtualCash: cashRows.reduce((sum, row) => sum + numberValue((row as Record<string, unknown>).cash), 0),
      trades: adminResults[2].count ?? adminTrades.length,
      positions: positionsResult.count ?? 0,
      orders: ordersResult.count ?? 0,
      activity,
    }
    auditLogs = (auditRows as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      action: String(row.action),
      actor: row.actor_id ? String(row.actor_id) : 'System',
      target: [row.target_table, row.target_id].filter(Boolean).join(': ') || '—',
      createdAt: String(row.created_at),
    }))
  }

  const settingsValue = (settingsRow as { value?: Record<string, unknown> } | null)?.value
  return {
    user: profileData,
    account: { userId: String(account.user_id), cash: numberValue(account.cash), startingBalance: numberValue(account.starting_balance) },
    positions: (positionRows as Array<Record<string, unknown>>).map((row) => ({
      marketId: String(row.market_id),
      quantity: numberValue(row.quantity),
      averagePrice: numberValue(row.average_price),
      realizedPnl: numberValue(row.realized_pnl),
    })),
    orders: (orderRows as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      marketId: String(row.market_id),
      side: row.side as Order['side'],
      orderType: row.order_type as Order['orderType'],
      quantity: numberValue(row.quantity),
      limitPrice: row.limit_price == null ? undefined : numberValue(row.limit_price),
      status: row.status as Order['status'],
      createdAt: String(row.created_at),
      filledAt: row.filled_at ? String(row.filled_at) : undefined,
      averageFillPrice: row.average_fill_price == null ? undefined : numberValue(row.average_fill_price),
      rejectionReason: row.rejection_reason ? String(row.rejection_reason) : undefined,
    })),
    trades: (tradeRows as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      orderId: String(row.order_id),
      userId: String(row.user_id),
      marketId: String(row.market_id),
      side: row.side as Trade['side'],
      quantity: numberValue(row.quantity),
      executionPrice: numberValue(row.execution_price),
      totalValue: numberValue(row.total_value),
      realizedPnl: numberValue(row.realized_pnl),
      createdAt: String(row.created_at),
    })),
    transactions: (transactionRows as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      tradeId: row.trade_id ? String(row.trade_id) : undefined,
      type: String(row.type),
      amount: numberValue(row.amount),
      balanceAfter: numberValue(row.balance_after),
      createdAt: String(row.created_at),
    })),
    notifications: (notificationRows as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      title: String(row.title),
      body: String(row.body),
      read: Boolean(row.read_at),
      createdAt: String(row.created_at),
    })),
    watchlistId,
    watchlistMarketIds: (watchlistItems as Array<Record<string, unknown>>).map((row) => String(row.market_id)),
    settings: mapSettings(settingsValue),
    auditLogs,
    adminSummary,
    warnings,
  }
}

export function SupabaseTradingProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<TradingState>(initialState)
  const [session, setSession] = useState<UserProfile | null>(null)
  const [authUser, setAuthUser] = useState<User | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [marketsLoading, setMarketsLoading] = useState(true)
  const [dataError, setDataError] = useState<string | null>(null)
  const [marketError, setMarketError] = useState<string | null>(null)
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([])
  const [watchlistId, setWatchlistId] = useState<string | null>(null)
  const [watchlistMarketIds, setWatchlistMarketIds] = useState<string[]>([])
  const [adminSummary, setAdminSummary] = useState<AdminSummary | null>(null)
  const dataRequest = useRef(0)

  const refreshMarkets = useCallback(async () => {
    if (!supabase) {
      setMarketsLoading(false)
      setMarketError('Supabase configuration is missing. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.')
      return
    }
    setMarketsLoading(true)
    try {
      const warnings: string[] = []
      const [marketResult, settingsResult] = await Promise.all([
        readOptional('Markets', supabase.from('markets')
          .select('id,symbol,name,category,current_price,previous_close,volume,day_low,day_high,year_low,year_high,is_tradable,is_archived,data_mode')
          .order('symbol', { ascending: true }), [], warnings),
        readOptional('Platform settings', supabase.from('platform_settings').select('value').eq('key', 'trading').maybeSingle(), null, warnings),
      ])
      setState((current) => ({
        ...current,
        markets: ((marketResult.data ?? []) as Array<Record<string, unknown>>).map(mapMarket),
        settings: mapSettings((settingsResult.data as { value?: Record<string, unknown> } | null)?.value),
      }))
      setMarketError(warnings.length ? warnings.join(' ') : null)
    } catch (error) {
      setMarketError('Markets: ' + displayError(error))
    } finally {
      setMarketsLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false)
      setMarketsLoading(false)
      setMarketError('Supabase configuration is missing. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.')
      return
    }

    let active = true
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setAuthUser(nextSession?.user ?? null)
      setAuthLoading(false)
    })
    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return
      if (error) setDataError(displayError(error))
      setAuthUser(data.session?.user ?? null)
      setAuthLoading(false)
    }).catch((error: unknown) => {
      if (!active) return
      setDataError('Authentication session: ' + displayError(error))
      setAuthUser(null)
      setAuthLoading(false)
    })
    void refreshMarkets()
    return () => {
      active = false
      authListener.subscription.unsubscribe()
    }
  }, [refreshMarkets])

  const refreshData = useCallback(async () => {
    if (!authUser || !supabase) return
    const requestId = ++dataRequest.current
    setDataError(null)
    try {
      const next = await loadAccountData(authUser.id)
      if (requestId !== dataRequest.current) return
      setSession(next.user)
      setState((current) => ({
        ...current,
        user: next.user,
        account: next.account,
        positions: next.positions,
        orders: next.orders,
        trades: next.trades,
        settings: next.settings,
      }))
      setNotifications(next.notifications)
      setTransactions(next.transactions)
      setAuditLogs(next.auditLogs)
      setWatchlistId(next.watchlistId)
      setWatchlistMarketIds(next.watchlistMarketIds)
      setAdminSummary(next.adminSummary)
      setDataError(next.warnings.length ? next.warnings.join(' ') : null)
    } catch (error) {
      if (requestId === dataRequest.current) setDataError(displayError(error))
    }
  }, [authUser])

  useEffect(() => {
    if (!authUser) {
      dataRequest.current += 1
      setSession(null)
      setState((current) => ({ ...initialState, markets: current.markets }))
      setNotifications([])
      setTransactions([])
      setAuditLogs([])
      setWatchlistId(null)
      setWatchlistMarketIds([])
      setAdminSummary(null)
      setDataError(null)
      return
    }
    void refreshData()
  }, [authUser, refreshData])

  const value = useMemo<TradingContextValue>(() => ({
    ...state,
    session,
    isAuthenticated: Boolean(authUser),
    loading: authLoading || (Boolean(authUser) && !session && !dataError),
    marketsLoading,
    dataError,
    marketError,
    notifications,
    transactions,
    auditLogs,
    watchlistId,
    watchlistMarketIds,
    adminSummary,
    metrics: {
      ...portfolioMetrics(state),
      realizedPnl: state.trades.reduce((total, trade) => total + trade.realizedPnl, 0),
    },
    async login(email, password) {
      if (!supabase) throw new Error('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.')
      const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
      if (error) throw new Error(displayError(error))
      setAuthUser(data.session?.user ?? null)
    },
    async signup(email, password, displayName) {
      if (!supabase) throw new Error('Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.')
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: { display_name: displayName.trim() },
          emailRedirectTo: window.location.origin + '/app',
        },
      })
      if (error) throw new Error(displayError(error))
      if (data.session?.user) setAuthUser(data.session.user)
      return Boolean(data.session)
    },
    async logout() {
      if (!supabase) return
      const { error } = await supabase.auth.signOut()
      if (error) {
        const message = displayError(error)
        setDataError(message)
        throw new Error(message)
      }
    },
    async submitVirtualOrder(request) {
      if (!supabase || !authUser) throw new Error('Sign in to place a paper order.')
      const { data, error } = await supabase.rpc('place_paper_order', {
        p_market_id: request.marketId,
        p_side: request.side,
        p_order_type: request.orderType,
        p_quantity: request.quantity,
        p_limit_price: request.limitPrice ?? null,
      })
      if (error) throw new Error(displayError(error))
      const result = Array.isArray(data) ? data[0] : data
      const message = result?.message ?? (result?.status === 'filled' ? 'Paper order filled.' : 'Paper order submitted.')
      await refreshData()
      return String(message)
    },
    async cancelVirtualOrder(orderId) {
      if (!supabase || !authUser) throw new Error('Sign in to cancel a paper order.')
      const { error } = await supabase.rpc('cancel_paper_order', { p_order_id: orderId })
      if (error) throw new Error(displayError(error))
      await refreshData()
    },
    async toggleWatchlist(marketId) {
      if (!supabase || !authUser) throw new Error('Sign in to update your watchlist.')
      let targetWatchlistId = watchlistId
      if (!targetWatchlistId) {
        const created = await supabase.from('watchlists').insert({ user_id: authUser.id, name: 'Primary' }).select('id').single()
        if (created.error) throw new Error(displayError(created.error))
        targetWatchlistId = String(created.data.id)
        setWatchlistId(targetWatchlistId)
      }
      if (watchlistMarketIds.includes(marketId)) {
        const { error } = await supabase.from('watchlist_items').delete().eq('watchlist_id', targetWatchlistId).eq('market_id', marketId)
        if (error) throw new Error(displayError(error))
      } else {
        const { error } = await supabase.from('watchlist_items').insert({ watchlist_id: targetWatchlistId, market_id: marketId })
        if (error) throw new Error(displayError(error))
      }
      await refreshData()
    },
    async markAllNotificationsRead() {
      if (!supabase || !authUser) return
      const { error } = await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('user_id', authUser.id).is('read_at', null)
      if (error) setDataError(displayError(error))
      else setNotifications((current) => current.map((item) => ({ ...item, read: true })))
    },
    refreshData,
    refreshMarkets,
  }), [state, session, authUser, authLoading, marketsLoading, dataError, marketError, notifications, transactions, auditLogs, watchlistId, watchlistMarketIds, adminSummary, refreshData, refreshMarkets])

  return <TradingContext.Provider value={value}>{children}</TradingContext.Provider>
}

export function useTrading() {
  const context = useContext(TradingContext)
  if (!context) throw new Error('useTrading must be used inside SupabaseTradingProvider')
  return context
}
