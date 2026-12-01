import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { MarketChart } from './MarketChart'
import { EmptyState, Panel, SectionHeader, StatusPill } from './Primitives'
import { supabase } from '../lib/supabase'
import { useTrading } from '../services/trading-context'
import { money } from '../utils/format'

interface SimulationSettingsRow {
  up_probability: number | string
  down_probability: number | string
  flat_probability: number | string
  volatility: number | string
  maximum_move: number | string
}

const defaults = { up: 45, down: 45, flat: 10, volatility: 2, maximumMove: 5 }

function withTimeout<T>(request: PromiseLike<T>, name: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${name} request timed out after 10 seconds.`)), 10_000)
  })
  return Promise.race([Promise.resolve(request), timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

function percentInput(value: number | string) {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? String(parsed * 100) : '0'
}

export function AdminSimulationControls() {
  const { markets, refreshMarkets } = useTrading()
  const queryClient = useQueryClient()
  const simulatedMarkets = useMemo(() => markets.filter((market) => market.dataMode === 'SIMULATED DATA'), [markets])
  const [marketId, setMarketId] = useState('')
  const [settings, setSettings] = useState(defaults)
  const [loadingSettings, setLoadingSettings] = useState(false)
  const [saving, setSaving] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const market = simulatedMarkets.find((item) => item.id === marketId) ?? null
  const probabilitiesTotal = settings.up + settings.down + settings.flat
  const valid = [settings.up, settings.down, settings.flat].every((value) => value >= 0 && value <= 100)
    && Math.abs(probabilitiesTotal - 100) < 0.001
    && settings.volatility > 0
    && settings.maximumMove >= settings.volatility
    && settings.maximumMove <= 50

  useEffect(() => {
    if (!marketId && simulatedMarkets[0]) setMarketId(simulatedMarkets[0].id)
  }, [marketId, simulatedMarkets])

  useEffect(() => {
    let active = true
    async function loadSettings() {
      if (!marketId) return
      if (!supabase) {
        setError('Supabase is not configured.')
        setLoadingSettings(false)
        return
      }
      setLoadingSettings(true)
      setError('')
      try {
        const client = supabase
        const { data, error: requestError } = await withTimeout(client
          .from('market_simulation_settings')
          .select('up_probability,down_probability,flat_probability,volatility,maximum_move')
          .eq('market_id', marketId)
          .maybeSingle(), 'Simulation settings')
        if (!active) return
        if (requestError) {
          setError(`Simulation settings could not be loaded: ${requestError.message}`)
        } else if (data) {
          const row = data as SimulationSettingsRow
          setSettings({
            up: Number(percentInput(row.up_probability)),
            down: Number(percentInput(row.down_probability)),
            flat: Number(percentInput(row.flat_probability)),
            volatility: Number(percentInput(row.volatility)),
            maximumMove: Number(percentInput(row.maximum_move)),
          })
        } else {
          setSettings(defaults)
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load simulation settings.')
      } finally {
        if (active) setLoadingSettings(false)
      }
    }
    void loadSettings()
    return () => { active = false }
  }, [marketId])

  function setSetting(key: keyof typeof defaults, value: string) {
    setSettings((current) => ({ ...current, [key]: value === '' ? 0 : Number(value) }))
  }

  async function saveSettings() {
    if (!supabase || !market || !valid) return
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const client = supabase
      const { error: requestError } = await withTimeout(client.rpc('configure_market_simulation', {
        p_market_id: market.id,
        p_up_probability: settings.up / 100,
        p_down_probability: settings.down / 100,
        p_flat_probability: settings.flat / 100,
        p_volatility: settings.volatility / 100,
        p_maximum_move: settings.maximumMove / 100,
      }), 'Save simulation settings')
      if (requestError) setError(`Could not save simulation settings: ${requestError.message}`)
      else setMessage(`${market.symbol} simulation settings saved.`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save simulation settings.')
    } finally {
      setSaving(false)
    }
  }

  async function generateCandle() {
    if (!supabase || !market) return
    setGenerating(true)
    setError('')
    setMessage('')
    try {
      const client = supabase
      const { data, error: requestError } = await withTimeout(client.rpc('simulate_market_candle', { p_market_id: market.id }), 'Generate market candle')
      if (requestError) {
        setError(`Could not generate candle: ${requestError.message}`)
      } else {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['market-candles', market.id] }),
          refreshMarkets(),
        ])
        const candle = data as { close?: number | string } | null
        setMessage(`${market.symbol} advanced one simulated hourly candle${candle?.close == null ? '.' : ` to ${money(Number(candle.close), market.price < 5 ? 4 : 2)}.`}`)
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not generate candle.')
    } finally {
      setGenerating(false)
    }
  }

  return (
    <Panel>
      <SectionHeader title="Simulated Market Controls" action={<StatusPill tone="amber">Paper simulation</StatusPill>} />
      {!simulatedMarkets.length ? <EmptyState title="No simulated markets" body="Add or mark a market as SIMULATED DATA before configuring its candles." /> : (
        <div className="admin-section-body">
          <div className="admin-control-grid">
            <label>Simulated market
              <select value={marketId} onChange={(event) => { setMarketId(event.target.value); setMessage('') }}>
                {simulatedMarkets.map((item) => <option key={item.id} value={item.id}>{item.symbol} · {item.name}</option>)}
              </select>
            </label>
            <div className="simulation-probabilities">
              <label>Up candle chance (%)<input type="number" min="0" max="100" step="1" value={settings.up} onChange={(event) => setSetting('up', event.target.value)} /></label>
              <label>Down candle chance (%)<input type="number" min="0" max="100" step="1" value={settings.down} onChange={(event) => setSetting('down', event.target.value)} /></label>
              <label>Flat candle chance (%)<input type="number" min="0" max="100" step="1" value={settings.flat} onChange={(event) => setSetting('flat', event.target.value)} /></label>
            </div>
            <div className="simulation-probabilities">
              <label>Volatility (%)<input type="number" min="0.01" max="50" step="0.1" value={settings.volatility} onChange={(event) => setSetting('volatility', event.target.value)} /></label>
              <label>Maximum move (%)<input type="number" min="0.01" max="50" step="0.1" value={settings.maximumMove} onChange={(event) => setSetting('maximumMove', event.target.value)} /></label>
              <div className="simulation-total">Direction probabilities: {probabilitiesTotal.toFixed(2)}%</div>
            </div>
            <p className="form-note">These probabilities affect only the direction of the next generated market candle. They do not set or guarantee any trader’s individual win rate. Each generated row advances simulated market time by one hour.</p>
            {!valid && <p className="form-error" role="alert">Direction probabilities must total 100%. Volatility must be positive and no greater than the maximum move (up to 50%).</p>}
            {error && <p className="form-error" role="alert">{error}</p>}
            {message && <p className="form-success" role="status">{message}</p>}
            <div className="admin-actions">
              <button className="secondary" type="button" disabled={!valid || loadingSettings || saving} onClick={() => void saveSettings()}>{saving ? 'Saving…' : 'Save simulation settings'}</button>
              <button className="primary" type="button" disabled={loadingSettings || generating} onClick={() => void generateCandle()}>{generating ? 'Generating…' : 'Generate next hourly candle'}</button>
            </div>
          </div>
          {market && <div className="admin-chart-preview">
            <div className="admin-preview-heading"><strong>{market.symbol} candle preview</strong><span>Current price {money(market.price, market.price < 5 ? 4 : 2)}</span></div>
            <MarketChart market={market} compact interval="1h" />
          </div>}
        </div>
      )}
    </Panel>
  )
}
