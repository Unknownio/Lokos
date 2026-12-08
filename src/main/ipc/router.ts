import { app, ipcMain, shell, type IpcMainInvokeEvent, type WebContents } from 'electron'
import type { IpcChannel, IpcEventMap, IpcEventName, IpcInvokeMap, IpcResult } from '@shared/ipc'
import { IPC_CHANNELS } from '@shared/ipc'
import { ProviderError } from '../providers/errors'
import { redact } from '../security/redact'
import { IPC_SCHEMAS } from './schemas'
import type { Logger } from '../logger'

type Handler<C extends IpcChannel> = (
  payload: IpcInvokeMap[C]['req'],
  ctx: { sender: WebContents }
) => Promise<IpcInvokeMap[C]['res']> | IpcInvokeMap[C]['res']

export type Handlers = { [C in IpcChannel]: Handler<C> }

/**
 * Registers every IPC handler with:
 *  - sender verification (only our own top-level app frame may call),
 *  - zod payload validation,
 *  - uniform, redacted error envelopes.
 */
export function registerIpc(handlers: Handlers, isTrustedUrl: (url: string) => boolean, log: Logger): void {
  for (const channel of IPC_CHANNELS) {
    const schema = IPC_SCHEMAS[channel]
    const handler = handlers[channel] as Handler<IpcChannel>
    ipcMain.handle(channel, async (event: IpcMainInvokeEvent, raw: unknown): Promise<IpcResult<unknown>> => {
      const frame = event.senderFrame
      if (!frame || frame.parent !== null || !isTrustedUrl(frame.url)) {
        log.warn('rejected IPC from untrusted frame', { channel, url: frame?.url ?? 'unknown' })
        return { ok: false, error: { code: 'forbidden', message: 'IPC caller is not trusted.' } }
      }
      const parsed = schema.safeParse(raw)
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        const message = `Invalid request for ${channel}: ${issue ? `${issue.path.join('.') || 'payload'} — ${issue.message}` : 'validation failed'}`
        return { ok: false, error: { code: 'validation', message } }
      }
      try {
        const data = await handler(parsed.data as never, { sender: event.sender })
        return { ok: true, data }
      } catch (e) {
        if (e instanceof ProviderError) return { ok: false, error: { code: e.code, message: e.message } }
        const message = redact((e as Error)?.message ?? String(e))
        log.error('IPC handler failed', { channel, message, stack: redact((e as Error)?.stack ?? '') })
        return { ok: false, error: { code: 'internal', message } }
      }
    })
  }
}

export function sendEvent<E extends IpcEventName>(target: WebContents, name: E, payload: IpcEventMap[E]): void {
  if (!target.isDestroyed()) target.send(name, payload)
}

/** Only http(s) links may be opened in the system browser. */
export async function openExternalSafe(url: string): Promise<void> {
  const u = new URL(url)
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new ProviderError('bad_request', 'Only web links can be opened.')
  await shell.openExternal(u.toString())
}

export function appVersion(): string {
  return app.getVersion()
}
