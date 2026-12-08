import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// The dev PocketBase (../dev-app, see dev-app.example/). Override with PB_DEV_URL.
const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {}
const pb = env.PB_DEV_URL ?? 'http://127.0.0.1:8095'

/**
 * A unique ID for this build, and a `/version.json` that reports it.
 *
 * Deliberately a timestamp, not a content hash: re-deploying identical code is
 * still a new deploy, and a content hash would be unchanged, so an open tab
 * would never notice it had been superseded. The same value is baked into the
 * bundle (`__BUILD_ID__`) and written to the build output, which PocketBase
 * serves from pb_public. The client compares the two on navigation
 * (src/lib/useVersionCheck.ts).
 */
const BUILD_ID = Date.now().toString(36)

function buildVersionFile(): Plugin {
  return {
    name: 'build-version',
    apply: 'build',
    // emitFile puts it in the build output with no Node imports needed here.
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: `${JSON.stringify({ build: BUILD_ID })}\n` })
    },
  }
}

export default defineConfig({
  plugins: [react(), buildVersionFile()],
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  server: {
    host: '0.0.0.0', // reachable on the LAN
    port: 5173,
    strictPort: true,
    // Same-origin API in dev, exactly like production where PocketBase serves the build.
    proxy: {
      '/api': { target: pb, changeOrigin: true },
      '/_': { target: pb, changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist', // baked into the image as /pb_public
    emptyOutDir: true,
  },
})
