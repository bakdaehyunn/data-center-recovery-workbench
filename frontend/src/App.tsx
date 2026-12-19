import { Route, Routes } from 'react-router-dom'
import { AppShell } from './app/AppShell'
import { PlatformStatusPage } from './features/platform-status/PlatformStatusPage'
import { RecoveryCasePage } from './features/recovery-case'
import { RecoveryChatPage } from './features/recovery-chat/RecoveryChatPage'
import { RecoveryReplayPage } from './features/recovery-chat/RecoveryReplayPage'
import { RecoveryQueuePage } from './features/recovery-queue/RecoveryQueuePage'
import { ReviewInboxPage } from './features/review-inbox/ReviewInboxPage'
import { EmptyState } from './components/ui'
import './App.css'

function NotFoundPage() {
  return (
    <AppShell>
      <EmptyState
        title="Workspace not found"
        description="Return to the recovery queue to continue."
        action={{ label: 'Return to recovery queue', href: '/recovery-queue' }}
      />
    </AppShell>
  )
}

export default function App() {
  return (
      <Routes>
        <Route path="/" element={<RecoveryChatPage />} />
        <Route path="/recovery-replay" element={<RecoveryReplayPage />} />
        <Route path="/recovery-queue" element={<RecoveryQueuePage />} />
        <Route path="/recovery-cases/:incidentId" element={<RecoveryCasePage />} />
        <Route path="/findings/:incidentId" element={<RecoveryCasePage />} />
        <Route path="/reviews" element={<ReviewInboxPage />} />
        <Route path="/platform-status" element={<PlatformStatusPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
  )
}
