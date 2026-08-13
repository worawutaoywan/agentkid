import type { CliAiApi } from '../preload/index'

declare global {
  interface Window {
    claia: CliAiApi
  }
}

export {}
