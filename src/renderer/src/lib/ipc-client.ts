import type { IpcChannel, IpcEventMap, IpcEventName, IpcInvokeMap, IpcResult } from '@shared/ipc'

export class IpcCallError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

function getBridge() {
  return typeof window !== 'undefined' ? window.lokos : undefined
}

export async function ipcInvoke<C extends IpcChannel>(
  channel: C,
  ...args: IpcInvokeMap[C]['req'] extends void ? [] : [IpcInvokeMap[C]['req']]
): Promise<IpcInvokeMap[C]['res']> {
  const bridge = getBridge()
  if (!bridge) {
    throw new IpcCallError(
      'bridge_missing',
      'Lokos desktop bridge not detected. Open Lokos in the Electron desktop window rather than a standard web browser tab.'
    )
  }
  const payload = args[0]
  const res = (await bridge.invoke(channel, payload)) as IpcResult<IpcInvokeMap[C]['res']>
  if (!res.ok) throw new IpcCallError(res.error.code, res.error.message)
  return res.data
}

export function ipcOn<E extends IpcEventName>(
  event: E,
  listener: (payload: IpcEventMap[E]) => void
): () => void {
  const bridge = getBridge()
  if (!bridge) return () => undefined
  return bridge.on(event, listener as (p: unknown) => void)
}
