import { createClient } from '@redis/client'

export async function connectRedis(url, broadcast, channel = 'krikbuzz:balls') {
  let started = false
  const publisher = createClient({
    url,
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 4000,
      reconnectStrategy: retries => started ? Math.min(250 * (retries + 1), 5000) : false
    }
  })
  const subscriber = publisher.duplicate()
  for (const client of [publisher, subscriber]) {
    client.on('error', error => console.error('Redis connection', error.message))
  }
  function close() {
    if (publisher.isOpen) publisher.destroy()
    if (subscriber.isOpen) subscriber.destroy()
  }

  function receive(text) {
    try {
      broadcast(JSON.parse(text))
    } catch (error) {
      console.error('Invalid Redis event', error.message)
    }
  }

  try {
    await publisher.connect()
    await subscriber.connect()
    await subscriber.subscribe(channel, receive)
    started = true
  } catch (error) {
    close()
    throw error
  }

  return {
    client: publisher,
    publish(event) {
      return publisher.publish(channel, JSON.stringify(event))
    },
    close
  }
}
