import type { McpServerDTO, McpServerInput, McpTransportKind } from '@shared/types'
import clsx from 'clsx'
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  FileText,
  FolderPlus,
  Globe,
  Loader2,
  PlugZap,
  Plus,
  RefreshCw,
  Save,
  Server,
  Terminal,
  Trash2,
  Wrench
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { ipcInvoke } from '../lib/ipc-client'
import { useAppStore } from '../store/app-store'
import { Modal } from './Overlays'
import { Badge, Button, IconButton, Input, Select, StatusDot, Switch, Textarea } from './ui'

function parseKeyValueLines(raw: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    const k = trimmed.slice(0, eq).trim()
    const v = trimmed.slice(eq + 1).trim()
    if (k) out[k] = v
  }
  return out
}

function splitShellArgs(raw: string): string[] {
  const tokens: string[] = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(raw)) !== null) {
    tokens.push(m[1] ?? m[2] ?? m[3] ?? '')
  }
  return tokens
}

export function McpServersModal() {
  const open = useAppStore((s) => s.mcpModalOpen)
  const setOpen = useAppStore((s) => s.setMcpModalOpen)
  const mcpServers = useAppStore((s) => s.mcpServers)
  const createMcpServer = useAppStore((s) => s.createMcpServer)
  const updateMcpServer = useAppStore((s) => s.updateMcpServer)
  const deleteMcpServer = useAppStore((s) => s.deleteMcpServer)
  const reconnectMcpServer = useAppStore((s) => s.reconnectMcpServer)
  const saveMcpJson = useAppStore((s) => s.saveMcpJson)
  const pushToast = useAppStore((s) => s.pushToast)

  const [tab, setTab] = useState<'servers' | 'json'>('servers')
  const [addingCustom, setAddingCustom] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  // Custom server form state
  const [name, setName] = useState('')
  const [transport, setTransport] = useState<McpTransportKind>('stdio')
  const [command, setCommand] = useState('npx')
  const [argsText, setArgsText] = useState('-y @modelcontextprotocol/server-filesystem C:\\Path\\To\\Folder')
  const [envText, setEnvText] = useState('')
  const [url, setUrl] = useState('https://search.parallel.ai/mcp')
  const [headersText, setHeadersText] = useState('')

  // mcp.json editor state
  const [jsonText, setJsonText] = useState('{\n  "mcpServers": {}\n}')
  const [savingJson, setSavingJson] = useState(false)

  useEffect(() => {
    if (!open) return
    if (tab === 'json') {
      void ipcInvoke('mcp:getJson')
        .then((raw) => setJsonText(raw))
        .catch(() => {})
    }
  }, [open, tab, mcpServers.length])

  const totalConnectedTools = useMemo(
    () =>
      mcpServers.reduce(
        (acc, s) =>
          acc +
          (s.enabled && s.status === 'connected'
            ? s.tools.length + (s.resources.length > 0 ? 1 : 0)
            : 0),
        0
      ),
    [mcpServers]
  )

  const hasParallelSearch = useMemo(
    () =>
      mcpServers.some(
        (s) =>
          s.url.trim().toLowerCase() === 'https://search.parallel.ai/mcp' ||
          s.name.trim().toLowerCase() === 'parallel search mcp'
      ),
    [mcpServers]
  )

  const quickAddParallelSearch = async () => {
    try {
      setBusyId('preset-parallel')
      await createMcpServer({
        name: 'Parallel Search MCP',
        transport: 'http',
        url: 'https://search.parallel.ai/mcp',
        enabled: true
      })
    } finally {
      setBusyId(null)
    }
  }

  const quickAddFilesystemFolder = async () => {
    try {
      const folder = await ipcInvoke('agents:pickFolder')
      if (!folder) return
      setBusyId('preset-fs')
      const base = folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'docs'
      const slug = base.toLowerCase().replace(/[^a-z0-9_-]+/g, '-') || 'folder'
      const uniqueName = mcpServers.some((s) => s.name.toLowerCase() === `filesystem-${slug}`)
        ? `filesystem-${slug}-${mcpServers.length + 1}`
        : `filesystem-${slug}`
      await createMcpServer({
        name: uniqueName,
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-filesystem', folder],
        enabled: true
      })
    } finally {
      setBusyId(null)
    }
  }

  const quickAddMemoryGraph = async () => {
    try {
      setBusyId('preset-mem')
      const uniqueName = mcpServers.some((s) => s.name.toLowerCase() === 'knowledge-graph')
        ? `knowledge-graph-${mcpServers.length + 1}`
        : 'knowledge-graph'
      await createMcpServer({
        name: uniqueName,
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-memory'],
        enabled: true
      })
    } finally {
      setBusyId(null)
    }
  }

  const submitCustomServer = async () => {
    if (!name.trim()) {
      pushToast('error', 'Enter a name for the MCP server.')
      return
    }
    if (transport === 'stdio' && !command.trim()) {
      pushToast('error', 'Enter a command (e.g. npx, uvx, node, python) for stdio MCP.')
      return
    }
    if (transport === 'http' && !url.trim()) {
      pushToast('error', 'Enter an HTTP/SSE endpoint URL for the MCP server.')
      return
    }

    const payload: McpServerInput =
      transport === 'http'
        ? {
            name: name.trim(),
            transport: 'http',
            url: url.trim(),
            headers: parseKeyValueLines(headersText),
            enabled: true
          }
        : {
            name: name.trim(),
            transport: 'stdio',
            command: command.trim(),
            args: splitShellArgs(argsText),
            env: parseKeyValueLines(envText),
            enabled: true
          }

    setBusyId('creating-custom')
    try {
      await createMcpServer(payload)
      setName('')
      setEnvText('')
      setHeadersText('')
      setAddingCustom(false)
    } finally {
      setBusyId(null)
    }
  }

  const toggleServerEnabled = async (srv: McpServerDTO, enabled: boolean) => {
    setBusyId(srv.id)
    try {
      await updateMcpServer(srv.id, {
        name: srv.name,
        transport: srv.transport,
        command: srv.command,
        args: srv.args,
        url: srv.url,
        enabled
      })
    } finally {
      setBusyId(null)
    }
  }

  const handleReconnect = async (id: string) => {
    setBusyId(id)
    try {
      await reconnectMcpServer(id)
    } finally {
      setBusyId(null)
    }
  }

  const handleSaveJson = async () => {
    setSavingJson(true)
    try {
      await saveMcpJson(jsonText)
      setTab('servers')
    } finally {
      setSavingJson(false)
    }
  }

  const insertSampleJson = () => {
    setJsonText(
      JSON.stringify(
        {
          mcpServers: {
            'Parallel Search MCP': {
              url: 'https://search.parallel.ai/mcp'
            },
            filesystem: {
              command: 'npx',
              args: ['-y', '@modelcontextprotocol/server-filesystem', 'C:\\Users\\Public\\Documents']
            }
          }
        },
        null,
        2
      )
    )
  }

  return (
    <Modal
      open={open}
      onClose={() => setOpen(false)}
      width="xl"
      title="Model Context Protocol (MCP) & Agent Documents"
      subtitle="Connect external MCP tool & document servers (LM Studio / Claude mcp.json compatible) across every local and cloud model in Lokos Agents."
      footer={
        <div className="flex w-full items-center justify-between text-[11.5px] text-[var(--fg-muted)]">
          <span>
            Built-in Documents Hub: <strong className="text-[var(--ok)]">Active</strong> · External MCP tools:{' '}
            <strong className="text-[var(--fg-primary)]">{totalConnectedTools}</strong>
          </span>
          <Button size="sm" variant="secondary" onClick={() => setOpen(false)}>
            Done
          </Button>
        </div>
      }
    >
      <div className="max-h-[72vh] space-y-3.5 overflow-y-auto pr-1 text-[12px]">
        {/* Built-in Zero-Setup Lokos Documents Hub Card */}
        <div className="flex items-start justify-between gap-3 rounded-[8px] border border-[var(--ok)]/35 bg-[var(--ok-soft)]/45 px-3.5 py-2.5">
          <div className="flex items-start gap-2.5">
            <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ok)]" />
            <div>
              <div className="flex flex-wrap items-center gap-1.5 font-medium text-[var(--fg-primary)]">
                <span>Lokos Documents Hub Bridge</span>
                <Badge tone="ok">Built-In · Zero Setup</Badge>
              </div>
              <p className="mt-0.5 text-[11.5px] text-[var(--fg-secondary)]">
                Agents can automatically list, search, read, and create documents in your{' '}
                <strong>Documents</strong> workspace using{' '}
                <code className="rounded bg-[var(--bg-elevated)] px-1 py-0.5 font-mono text-[10.5px]">
                  list_documents
                </code>
                ,{' '}
                <code className="rounded bg-[var(--bg-elevated)] px-1 py-0.5 font-mono text-[10.5px]">
                  read_document
                </code>
                , and{' '}
                <code className="rounded bg-[var(--bg-elevated)] px-1 py-0.5 font-mono text-[10.5px]">
                  save_document
                </code>
                .
              </p>
            </div>
          </div>
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ok)]" />
        </div>

        {/* Mode Switcher Tabs */}
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2">
          <div className="inline-flex rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5">
            <button
              type="button"
              onClick={() => setTab('servers')}
              className={clsx(
                'inline-flex h-7 items-center gap-1.5 rounded-[5px] px-3 text-[11.5px] font-medium transition-colors cursor-pointer',
                tab === 'servers'
                  ? 'bg-[var(--bg-active)] text-[var(--fg-primary)] shadow-xs'
                  : 'text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]'
              )}
            >
              <PlugZap className="h-3.25 w-3.25" />
              Connected Servers ({mcpServers.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('json')}
              className={clsx(
                'inline-flex h-7 items-center gap-1.5 rounded-[5px] px-3 text-[11.5px] font-medium transition-colors cursor-pointer',
                tab === 'json'
                  ? 'bg-[var(--bg-active)] text-[var(--fg-primary)] shadow-xs'
                  : 'text-[var(--fg-secondary)] hover:text-[var(--fg-primary)]'
              )}
            >
              <Code2 className="h-3.25 w-3.25" />
              Edit mcp.json (LM Studio Format)
            </button>
          </div>

          {tab === 'servers' && (
            <div className="flex flex-wrap items-center gap-1.5">
              {!hasParallelSearch && (
                <Button
                  size="xs"
                  variant="secondary"
                  disabled={busyId !== null}
                  onClick={() => void quickAddParallelSearch()}
                  title="Restore default Parallel Search MCP (https://search.parallel.ai/mcp)"
                >
                  {busyId === 'preset-parallel' ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Globe className="h-3 w-3 text-[var(--ok)]" />
                  )}
                  + Parallel Search MCP
                </Button>
              )}
              <Button
                size="xs"
                variant="secondary"
                disabled={busyId !== null}
                onClick={() => void quickAddFilesystemFolder()}
                title="Pick a local documents/code folder and connect @modelcontextprotocol/server-filesystem"
              >
                {busyId === 'preset-fs' ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <FolderPlus className="h-3 w-3 text-[var(--accent)]" />
                )}
                + Folder Filesystem MCP
              </Button>
              <Button
                size="xs"
                variant="secondary"
                disabled={busyId !== null}
                onClick={() => void quickAddMemoryGraph()}
                title="Connect @modelcontextprotocol/server-memory knowledge graph"
              >
                {busyId === 'preset-mem' ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Server className="h-3 w-3 text-[var(--violet)]" />
                )}
                + Graph Memory MCP
              </Button>
              <Button
                size="xs"
                variant="primary"
                onClick={() => setAddingCustom((v) => !v)}
              >
                <Plus className="h-3 w-3" />
                Custom Server
              </Button>
            </div>
          )}
        </div>

        {tab === 'servers' ? (
          <div className="space-y-3">
            {addingCustom && (
              <div className="space-y-3 rounded-[8px] border border-[var(--border-strong)] bg-[var(--bg-surface)] p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[12.5px] font-semibold text-[var(--fg-primary)]">
                    Add Custom MCP Server
                  </span>
                  <button
                    type="button"
                    onClick={() => setAddingCustom(false)}
                    className="text-[11px] text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">
                      Server Name
                    </label>
                    <Input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. filesystem, sqlite-docs, github, fetch"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">
                      Transport
                    </label>
                    <Select
                      value={transport}
                      onChange={(e) => setTransport(e.target.value as McpTransportKind)}
                    >
                      <option value="stdio">Local Command (stdio)</option>
                      <option value="http">Remote / HTTP Streamable</option>
                    </Select>
                  </div>
                </div>

                {transport === 'stdio' ? (
                  <>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">
                          Executable Command
                        </label>
                        <Input
                          value={command}
                          onChange={(e) => setCommand(e.target.value)}
                          placeholder="npx, uvx, node, python"
                          className="font-mono"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">
                          Arguments (space-separated, quote paths with spaces)
                        </label>
                        <Input
                          value={argsText}
                          onChange={(e) => setArgsText(e.target.value)}
                          placeholder='-y @modelcontextprotocol/server-filesystem "C:\Users\Me\Documents"'
                          className="font-mono"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">
                        Environment Variables (optional, one <code className="font-mono">KEY=VALUE</code> per line — secrets auto-redacted)
                      </label>
                      <Textarea
                        rows={2}
                        value={envText}
                        onChange={(e) => setEnvText(e.target.value)}
                        placeholder="GITHUB_PERSONAL_ACCESS_TOKEN=ghp_..."
                        className="font-mono text-[11px]"
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">
                        MCP Endpoint URL (honors Strict Local-Only Mode)
                      </label>
                      <Input
                        value={url}
                        onChange={(e) => setUrl(e.target.value)}
                        placeholder="http://127.0.0.1:8080/mcp"
                        className="font-mono"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-[var(--fg-secondary)]">
                        HTTP Headers (optional, one <code className="font-mono">Header=Value</code> per line)
                      </label>
                      <Textarea
                        rows={2}
                        value={headersText}
                        onChange={(e) => setHeadersText(e.target.value)}
                        placeholder="Authorization=Bearer ..."
                        className="font-mono text-[11px]"
                      />
                    </div>
                  </>
                )}

                <div className="flex justify-end gap-2">
                  <Button size="xs" variant="secondary" onClick={() => setAddingCustom(false)}>
                    Cancel
                  </Button>
                  <Button
                    size="xs"
                    variant="primary"
                    disabled={busyId === 'creating-custom'}
                    onClick={() => void submitCustomServer()}
                  >
                    {busyId === 'creating-custom' ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <PlugZap className="h-3 w-3" />
                    )}
                    Add &amp; Connect Server
                  </Button>
                </div>
              </div>
            )}

            {mcpServers.length === 0 ? (
              <div className="rounded-[8px] border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-6 text-center">
                <PlugZap className="mx-auto h-6 w-6 text-[var(--fg-muted)]" />
                <div className="mt-2 text-[13px] font-medium text-[var(--fg-primary)]">
                  No external MCP servers configured yet
                </div>
                <p className="mx-auto mt-1 max-w-lg text-[11.5px] text-[var(--fg-muted)]">
                  Click <strong>+ Folder Filesystem MCP</strong> above to expose any folder of documents to your Agents, or switch to{' '}
                  <strong>Edit mcp.json</strong> to paste any LM Studio / Claude Desktop{' '}
                  <code className="font-mono">mcpServers</code> block directly.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {mcpServers.map((srv) => {
                  const isExpanded = expandedId === srv.id
                  const isBusy = busyId === srv.id || srv.status === 'connecting'
                  const statusTone =
                    !srv.enabled || srv.status === 'disabled'
                      ? 'muted'
                      : srv.status === 'connected'
                        ? 'ok'
                        : srv.status === 'error'
                          ? 'danger'
                          : 'accent'

                  return (
                    <div
                      key={srv.id}
                      className="rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => setExpandedId(isExpanded ? null : srv.id)}
                            className="text-[var(--fg-muted)] hover:text-[var(--fg-primary)] cursor-pointer"
                            title="Inspect discovered tools, resources, and logs"
                          >
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                          </button>
                          <StatusDot tone={statusTone} pulse={srv.status === 'connecting'} />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold text-[var(--fg-primary)]">
                                {srv.name}
                              </span>
                              <Badge tone="neutral">
                                {srv.transport === 'http' ? (
                                  <span className="inline-flex items-center gap-1">
                                    <Globe className="h-2.75 w-2.75" /> HTTP
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1">
                                    <Terminal className="h-2.75 w-2.75" /> STDIO
                                  </span>
                                )}
                              </Badge>
                              {srv.serverVersion && (
                                <span className="font-mono text-[10.5px] text-[var(--fg-muted)]">
                                  {srv.serverVersion}
                                </span>
                              )}
                            </div>
                            <div className="truncate font-mono text-[10.5px] text-[var(--fg-muted)]">
                              {srv.transport === 'http'
                                ? srv.url
                                : `${srv.command} ${srv.args.join(' ')}`}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <span
                            className={clsx(
                              'max-w-64 truncate text-[11px]',
                              srv.status === 'error'
                                ? 'text-[var(--danger)]'
                                : srv.status === 'connected'
                                  ? 'text-[var(--ok)]'
                                  : 'text-[var(--fg-muted)]'
                            )}
                            title={srv.statusMessage ?? ''}
                          >
                            {srv.statusMessage ?? srv.status}
                          </span>
                          <Switch
                            checked={srv.enabled}
                            onChange={(next) => void toggleServerEnabled(srv, next)}
                            label={`Enable ${srv.name}`}
                          />
                          <IconButton
                            size="sm"
                            title="Reconnect & refresh MCP tools"
                            disabled={!srv.enabled || isBusy}
                            onClick={() => void handleReconnect(srv.id)}
                          >
                            <RefreshCw className={clsx('h-3.5 w-3.5', isBusy && 'animate-spin')} />
                          </IconButton>
                          <IconButton
                            size="sm"
                            title="Remove MCP server"
                            onClick={() => void deleteMcpServer(srv.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-[var(--fg-muted)] hover:text-[var(--danger)]" />
                          </IconButton>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="space-y-2.5 border-t border-[var(--border-hairline)] bg-[var(--bg-elevated)]/40 px-3.5 py-2.5 text-[11.5px]">
                          {srv.status === 'error' && srv.statusMessage && (
                            <div className="rounded-[6px] border border-[var(--danger)]/35 bg-[var(--danger)]/10 px-2.5 py-1.5 text-[11px] text-[var(--danger)]">
                              {srv.statusMessage}
                            </div>
                          )}

                          <div>
                            <div className="mb-1 flex items-center gap-1.5 text-[10.5px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                              <Wrench className="h-3 w-3" />
                              Discovered Tools ({srv.tools.length})
                            </div>
                            {srv.tools.length === 0 ? (
                              <span className="text-[11px] text-[var(--fg-muted)]">
                                {srv.enabled
                                  ? 'No tools reported by this server.'
                                  : 'Enable server to discover tools.'}
                              </span>
                            ) : (
                              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                                {srv.tools.map((t) => (
                                  <div
                                    key={t.qualifiedName}
                                    className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5"
                                  >
                                    <div className="flex items-center justify-between gap-1.5">
                                      <code className="truncate font-mono text-[11px] font-medium text-[var(--fg-primary)]">
                                        {t.name}
                                      </code>
                                      <Badge tone={t.readOnlyHint ? 'ok' : 'warn'}>
                                        {t.readOnlyHint ? 'read' : 'gated'}
                                      </Badge>
                                    </div>
                                    <p className="mt-0.5 line-clamp-2 text-[10.5px] text-[var(--fg-muted)]">
                                      {t.description}
                                    </p>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          {srv.resources.length > 0 && (
                            <div>
                              <div className="mb-1 flex items-center gap-1.5 text-[10.5px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                                <FileText className="h-3 w-3" />
                                Document Resources ({srv.resources.length})
                              </div>
                              <div className="space-y-1">
                                {srv.resources.slice(0, 12).map((r) => (
                                  <div
                                    key={r.uri}
                                    className="flex items-center justify-between gap-2 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px]"
                                  >
                                    <span className="font-medium text-[var(--fg-primary)]">
                                      {r.name}
                                    </span>
                                    <code className="truncate font-mono text-[10.5px] text-[var(--fg-muted)]">
                                      {r.uri}
                                    </code>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {srv.recentLogs.length > 0 && (
                            <div>
                              <div className="mb-1 text-[10.5px] font-semibold tracking-wider text-[var(--fg-muted)] uppercase">
                                Server Diagnostics (stderr)
                              </div>
                              <pre className="max-h-28 overflow-y-auto rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-code)] p-2 font-mono text-[10.5px] whitespace-pre-wrap text-[var(--fg-secondary)]">
                                {srv.recentLogs.join('\n')}
                              </pre>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11.5px] text-[var(--fg-secondary)]">
                Paste or edit an LM Studio / Claude Desktop compatible{' '}
                <code className="rounded bg-[var(--bg-elevated)] px-1 py-0.5 font-mono text-[11px]">
                  mcp.json
                </code>{' '}
                configuration (<code className="font-mono">{'{ "mcpServers": { ... } }'}</code>).
              </p>
              <Button size="xs" variant="secondary" onClick={insertSampleJson}>
                Insert Sample mcp.json
              </Button>
            </div>

            <Textarea
              rows={14}
              value={jsonText}
              onChange={(e) => setJsonText(e.target.value)}
              className="font-mono text-[11.5px] leading-relaxed"
              spellCheck={false}
            />

            <div className="flex justify-end gap-2">
              <Button size="sm" variant="secondary" onClick={() => setTab('servers')}>
                Back to Servers
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={savingJson}
                onClick={() => void handleSaveJson()}
              >
                {savingJson ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                Save &amp; Connect mcp.json
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
