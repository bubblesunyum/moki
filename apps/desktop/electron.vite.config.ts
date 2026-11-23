import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: 'out/main'
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: 'out/preload',
      // sandbox:true preloads must load as CommonJS
      rollupOptions: {
        output: {
          format: 'cjs'
        }
      }
    }
  },
  renderer: {
    plugins: [react()],
    // One pinned dev port with a loud conflict: a taken default silently
    // reorigins the app and orphans the main window's localStorage.
    server: { port: 5173, strictPort: true },
    build: {
      outDir: 'out/renderer'
    }
  }
})
