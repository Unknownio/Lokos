import { useEffect } from 'react'
import { AppShell } from './components/AppShell'
import { ipcOn } from './lib/ipc-client'
import { stopSpeaking } from './lib/voice'
import { useAppStore } from './store/app-store'
import { AgentsView } from './views/AgentsView'
import { AnalyticsView } from './views/AnalyticsView'
import { ChatView } from './views/ChatView'
import { ComparisonView } from './views/ComparisonView'
import { DocumentsView } from './views/DocumentsView'
import { ModelsView } from './views/ModelsView'
import { PromptsView } from './views/PromptsView'
import { SettingsView } from './views/SettingsView'

export function App() {
  const ready = useAppStore((s) => s.ready)
  const bootError = useAppStore((s) => s.bootError)
  const section = useAppStore((s) => s.section)
  const bootstrap = useAppStore((s) => s.bootstrap)
  const handleStreamEvent = useAppStore((s) => s.handleStreamEvent)
  const handleComparisonStream = useAppStore((s) => s.handleComparisonStream)
  const handleAgentStream = useAppStore((s) => s.handleAgentStream)
  const setUpdateStatus = useAppStore((s) => s.setUpdateStatus)
  const reloadMemory = useAppStore((s) => s.reloadMemory)
  const setMcpServers = useAppStore((s) => s.setMcpServers)
  const pushToast = useAppStore((s) => s.pushToast)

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
    const offAgents = ipcOn('agents:stream', (payload) => {
      handleAgentStream(payload)
    })
    const offEmergency = ipcOn('agents:emergencyStopped', ({ count }) => {
      stopSpeaking()
      pushToast('info', `Emergency Stop triggered — halted ${count} active agent run(s).`)
    })
    const offMemory = ipcOn('memory:changed', () => {
      void reloadMemory()
    })
    const offMcp = ipcOn('mcp:changed', (servers) => {
      setMcpServers(servers)
    })
    return () => {
      offChat()
      offCompare()
      offUpdates()
      offAgents()
      offEmergency()
      offMemory()
      offMcp()
    }
  }, [
    handleStreamEvent,
    handleComparisonStream,
    handleAgentStream,
    setUpdateStatus,
    reloadMemory,
    setMcpServers,
    pushToast
  ])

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
      {section === 'agents' && <AgentsView />}
      {section === 'prompts' && <PromptsView />}
      {(section === 'analytics' || section === 'dashboard') && <AnalyticsView />}
      {section === 'settings' && <SettingsView />}
      {section === 'documents' && <DocumentsView />}
    </AppShell>
  )
}
