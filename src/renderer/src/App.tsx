import { useEffect } from 'react'
import { AppShell } from './components/AppShell'
import { ipcOn } from './lib/ipc-client'
import { useAppStore } from './store/app-store'
import { AnalyticsView } from './views/AnalyticsView'
import { ChatView } from './views/ChatView'
import { ComparisonView } from './views/ComparisonView'
import { ModelsView } from './views/ModelsView'
import { PhasePreviewView } from './views/PhasePreviewView'
import { PromptsView } from './views/PromptsView'
import { SettingsView } from './views/SettingsView'

export function App() {
  const ready = useAppStore((s) => s.ready)
  const bootError = useAppStore((s) => s.bootError)
  const section = useAppStore((s) => s.section)
  const bootstrap = useAppStore((s) => s.bootstrap)
  const handleStreamEvent = useAppStore((s) => s.handleStreamEvent)
  const handleComparisonStream = useAppStore((s) => s.handleComparisonStream)
  const setUpdateStatus = useAppStore((s) => s.setUpdateStatus)

  useEffect(() => {
    void bootstrap()
  }, [bootstrap])

  useEffect(() => {
    const offChat = ipcOn('chat:conversationStream', (payload) => {
      handleStreamEvent(payload)
    })
    const offCompare = ipcOn('comparison:stream', (payload) => {
      handleComparisonStream(payload)
    })
    const offUpdates = ipcOn('updates:changed', (status) => {
      setUpdateStatus(status)
    })
    return () => {
      offChat()
      offCompare()
      offUpdates()
    }
  }, [handleStreamEvent, handleComparisonStream, setUpdateStatus])

  if (!ready) {
    return (
      <div className="flex h-full items-center justify-center bg-[var(--bg-canvas)] text-[12px] text-[var(--fg-muted)]">
        Initializing Lokos workspace…
      </div>
    )
  }

  if (bootError) {
    return (
      <div className="flex h-full items-center justify-center bg-[var(--bg-canvas)] p-6">
        <div className="max-w-md rounded-[9px] border border-[var(--danger)]/40 bg-[var(--bg-surface)] p-5 text-[12px]">
          <div className="font-semibold text-[var(--danger)]">Startup failed</div>
          <p className="mt-1.5 text-[var(--fg-secondary)]">{bootError}</p>
        </div>
      </div>
    )
  }

  return (
    <AppShell>
      {section === 'chat' && <ChatView />}
      {section === 'compare' && <ComparisonView />}
      {(section === 'models' || section === 'providers') && <ModelsView />}
      {section === 'prompts' && <PromptsView />}
      {(section === 'analytics' || section === 'dashboard') && <AnalyticsView />}
      {section === 'settings' && <SettingsView />}
      {(section === 'agents' || section === 'documents') && (
        <PhasePreviewView section={section} />
      )}
    </AppShell>
  )
}
