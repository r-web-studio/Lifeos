import { defineConfig } from 'vite'

// The Freecode preview serves the app under a cloud hostname passed in FREECODE_PREVIEW_HOST.
// Without it, Vite keeps its default localhost-only host check.
export default defineConfig({
  server: {
    strictPort: true,
    allowedHosts: process.env.FREECODE_PREVIEW_HOST ? [process.env.FREECODE_PREVIEW_HOST] : [],
  },
})
