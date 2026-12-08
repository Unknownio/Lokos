import type { IpcChannel, IpcEventName } from '../shared/ipc'

export interface LokosBridge {
  invoke(channel: IpcChannel, payload?: unknown): Promise<unknown>
  on(event: IpcEventName, listener: (payload: unknown) => void): () => void
  platform: string
}

declare global {
  interface Window {
    lokos: LokosBridge
  }
}

export {}
