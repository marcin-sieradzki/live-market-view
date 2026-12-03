import type { Connect } from './feed.ts'

export const COINBASE_URL = 'wss://advanced-trade-ws.coinbase.com'

export function connectSocket(url: string): Connect {
  return (handlers) => {
    const socket = new WebSocket(url)
    socket.onopen = () => handlers.open()
    socket.onmessage = (message: MessageEvent<string>) => handlers.message(message.data)
    socket.onclose = () => handlers.close()
    return {
      send: (text) => socket.send(text),
      close: () => socket.close(),
    }
  }
}
