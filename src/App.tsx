import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppLayout } from './layouts/AppLayout'
import { AdminPage } from './pages/AdminPage'
import { AssetPage } from './pages/AssetPage'
import { AuthPage } from './pages/AuthPage'
import { HistoryPage } from './pages/HistoryPage'
import { LandingPage } from './pages/LandingPage'
import { MarketsPage } from './pages/MarketsPage'
import { NotificationsPage } from './pages/NotificationsPage'
import { OrdersPage } from './pages/OrdersPage'
import { OverviewPage } from './pages/OverviewPage'
import { PortfolioPage } from './pages/PortfolioPage'
import { SettingsPage } from './pages/SettingsPage'
import { TradePage } from './pages/TradePage'
import { WatchlistPage } from './pages/WatchlistPage'
import { SupabaseTradingProvider, useTrading } from './services/trading-context'

const queryClient = new QueryClient()

function ProtectedApp() {
  const { session, isAuthenticated, loading, dataError, refreshData, logout } = useTrading()

  if (loading) {
    return <main className="auth-page"><div className="auth-card"><strong>Loading your paper account...</strong></div></main>
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />
  }

  if (!session) {
    return (
      <main className="auth-page">
        <div className="auth-card">
          <h1>Account data unavailable</h1>
          <p>{dataError ?? 'Your Supabase profile could not be loaded.'}</p>
          <button className="primary" type="button" onClick={() => void refreshData()}>Retry</button>
          <button className="text-button" type="button" onClick={() => void logout()}>Log out</button>
        </div>
      </main>
    )
  }

  if (session.status !== 'active') {
    return <main className="auth-page"><div className="auth-card"><h1>Account unavailable</h1><p>This account is currently suspended. Contact an administrator for help.</p><button className="primary" type="button" onClick={() => void logout()}>Log out</button></div></main>
  }

  return (
    <AppLayout>
      <Routes>
        <Route index element={<OverviewPage />} />
        <Route path="markets" element={<MarketsPage />} />
        <Route path="markets/:symbol" element={<AssetPage />} />
        <Route path="trade" element={<TradePage />} />
        <Route path="portfolio" element={<PortfolioPage />} />
        <Route path="orders" element={<OrdersPage />} />
        <Route path="history" element={<HistoryPage />} />
        <Route path="watchlist" element={<WatchlistPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="admin" element={<AdminPage />} />
        <Route path="*" element={<Navigate to="/app" replace />} />
      </Routes>
    </AppLayout>
  )
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <SupabaseTradingProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<AuthPage mode="login" />} />
            <Route path="/signup" element={<AuthPage mode="signup" />} />
            <Route path="/app/*" element={<ProtectedApp />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </SupabaseTradingProvider>
    </QueryClientProvider>
  )
}

export default App
