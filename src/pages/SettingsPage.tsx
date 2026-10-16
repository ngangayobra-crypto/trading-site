import { Panel, SectionHeader, StatusPill } from '../components/Primitives'
import { useTrading } from '../services/trading-context'
import { money } from '../utils/format'

export function SettingsPage() {
  const { account, session, settings } = useTrading()

  return (
    <div className="page">
      <section className="workspace-grid">
        <Panel>
          <SectionHeader title="Profile" />
          <dl className="info-grid">
            <div><dt>Email</dt><dd>{session?.email}</dd></div>
            <div><dt>Display name</dt><dd>{session?.displayName}</dd></div>
            <div><dt>Role</dt><dd><StatusPill tone={session?.role === 'admin' ? 'amber' : 'neutral'}>{session?.role}</StatusPill></dd></div>
            <div><dt>Status</dt><dd>{session?.status}</dd></div>
          </dl>
        </Panel>
        <Panel>
          <SectionHeader title="Account Security" />
          <div className="settings-list">
            <label><span>Sign-in</span><StatusPill tone="neutral">Supabase email and password</StatusPill></label>
            <label><span>Account data</span><StatusPill tone="green">Saved to Supabase</StatusPill></label>
            <label><span>Starting paper balance</span><StatusPill tone="neutral">{money(account.startingBalance)}</StatusPill></label>
          </div>
        </Panel>
        <Panel>
          <SectionHeader title="Trading Limits" />
          <dl className="info-grid">
            <div><dt>Default virtual balance</dt><dd>{money(settings.defaultStartingBalance)}</dd></div>
            <div><dt>Minimum order</dt><dd>{money(settings.minimumOrderValue)}</dd></div>
            <div><dt>Maximum order</dt><dd>{money(settings.maximumOrderValue)}</dd></div>
            <div><dt>Fee</dt><dd>{(settings.tradingFeeRate * 100).toFixed(3)}%</dd></div>
            <div><dt>Registration</dt><dd>{settings.registrationEnabled ? 'Open' : 'Closed'}</dd></div>
            <div><dt>System</dt><dd>{settings.maintenanceMode ? 'Maintenance' : 'Operational'}</dd></div>
          </dl>
        </Panel>
      </section>
    </div>
  )
}
