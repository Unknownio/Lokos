import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC_CHANNELS, IPC_EVENTS, type IpcChannel, type IpcEventName } from '../shared/ipc'

/**
 * The only bridge between the sandboxed renderer and the main process.
 * Exposes exactly two functions, each restricted to an allow-list of channel names.
 * No Node APIs, no ipcRenderer object, no filesystem access are exposed.
 */
const channels = new Set<string>(IPC_CHANNELS)
const events = new Set<string>(IPC_EVENTS)

const api = {
  invoke(channel: IpcChannel, payload?: unknown): Promise<unknown> {
    if (!channels.has(channel)) return Promise.reject(new Error(`Unknown IPC channel: ${channel}`))
    return ipcRenderer.invoke(channel, payload)
  },
  on(event: IpcEventName, listener: (payload: unknown) => void): () => void {
    if (!events.has(event)) throw new Error(`Unknown IPC event: ${event}`)
    const wrapped = (_e: IpcRendererEvent, payload: unknown) => listener(payload)
    ipcRenderer.on(event, wrapped)
    return () => ipcRenderer.removeListener(event, wrapped)
  },
  platform: process.platform
}

contextBridge.exposeInMainWorld('lokos', Object.freeze(api))

export type LokosBridge = typeof api
