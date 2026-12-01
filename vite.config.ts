import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'

function midiAsBase64() {
  return {
    name: 'midi-as-base64',
    load(id: string) {
      const path = id.split('?')[0]
      if (!path.endsWith('.mid')) return undefined
      return `export default ${JSON.stringify(readFileSync(path).toString('base64'))}`
    },
  }
}

export default defineConfig({ plugins: [midiAsBase64(), react()] })
