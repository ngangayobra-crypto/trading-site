import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTrading } from '../services/trading-context'

export function AuthPage({ mode }: { mode: 'login' | 'signup' }) {
  const { login, signup, settings } = useTrading()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (mode === 'signup') {
        if (!settings.registrationEnabled) {
          setError('New account registration is currently closed.')
          return
        }
        const hasSession = await signup(email, password, displayName)
        if (hasSession) navigate('/app')
        else setNotice('Supabase did not start a session. To sign in immediately without an email link, turn off Confirm Email in your Supabase project’s Auth settings. If you already have an account, log in instead.')
      } else {
        await login(email, password)
        navigate('/app')
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Authentication failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-page">
      <form className="auth-card" onSubmit={submit}>
        <Link to="/" className="brand"><span className="brand-mark">R</span><strong>Red Ledger</strong></Link>
        <div>
          <span>PAPER TRADING</span>
          <h1>{mode === 'login' ? 'Log in to your simulator' : 'Create a paper account'}</h1>
          <p>Use your email and password to access your virtual trading account.</p>
        </div>
        {mode === 'signup' && (
          <label>Name
            <input autoComplete="name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} required maxLength={80} />
          </label>
        )}
        <label>Email
          <input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
        </label>
        <label>Password
          <input
            type="password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            minLength={mode === 'signup' ? 8 : 1}
            required
          />
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        {notice && <p className="form-note" role="status">{notice}</p>}
        <button className="primary" type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Log In' : 'Create Paper Account'}</button>
        <Link to={mode === 'login' ? '/signup' : '/login'}>{mode === 'login' ? 'Create account' : 'Already have an account?'}</Link>
        <small>Paper trading only. No deposits, withdrawals, or real-money orders.</small>
      </form>
    </main>
  )
}
