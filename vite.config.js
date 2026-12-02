import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'

const serverPort = process.env.PORT || 3180
const page = file => fileURLToPath(new URL(file, import.meta.url))

export default defineConfig({
  server: {
    proxy: { '/api': `http://localhost:${serverPort}` },
  },
  build: {
    rollupOptions: {
      input: {
        main: page('./index.html'),
        customer: page('./customer/index.html'),
        adCopy: page('./ad-copy/index.html'),
      },
    },
  },
})
