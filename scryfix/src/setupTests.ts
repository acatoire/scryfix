import { afterEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import '@testing-library/jest-dom/vitest'

afterEach(() => {
  cleanup()
})

// jsdom doesn't implement these — components that preview uploaded files call them directly.
if (!URL.createObjectURL) {
  let counter = 0
  URL.createObjectURL = () => `blob:mock-${++counter}`
  URL.revokeObjectURL = () => {}
}

// Node 25+ defines its own `localStorage` global, which shadows jsdom's and is `undefined` unless
// node runs with --localstorage-file (CI runs Node 26). Code under test only needs the Storage
// interface, so give it an in-memory one whenever the global isn't usable.
function hasUsableLocalStorage(): boolean {
  try {
    return typeof globalThis.localStorage?.clear === 'function'
  } catch {
    return false
  }
}

if (!hasUsableLocalStorage()) {
  const items = new Map<string, string>()
  const memoryStorage: Storage = {
    get length() {
      return items.size
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, String(value)),
  }
  Object.defineProperty(globalThis, 'localStorage', { value: memoryStorage, configurable: true, writable: true })
}
