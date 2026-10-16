import { EmptyState, Panel, SectionHeader, StatusPill } from '../components/Primitives'
import { useTrading } from '../services/trading-context'
import { dateTime } from '../utils/format'

export function NotificationsPage() {
  const { notifications, markAllNotificationsRead } = useTrading()
  const hasUnread = notifications.some((notification) => !notification.read)

  return (
    <div className="page">
      <Panel>
        <SectionHeader
          title="Notifications"
          action={hasUnread ? <button className="text-button" type="button" onClick={() => void markAllNotificationsRead()}>Mark all as read</button> : undefined}
        />
        {notifications.length === 0 ? <EmptyState title="No notifications" body="Order and account updates will appear here." /> : (
          <div className="notification-list">
            {notifications.map((notification) => (
              <article className="notification-item" key={notification.id}>
                <div className="notification-heading">
                  <strong>{notification.title}</strong>
                  <StatusPill tone={notification.read ? 'neutral' : 'green'}>{notification.read ? 'Read' : 'New'}</StatusPill>
                </div>
                <p>{notification.body}</p>
                <small>{dateTime(notification.createdAt)}</small>
              </article>
            ))}
          </div>
        )}
      </Panel>
    </div>
  )
}
