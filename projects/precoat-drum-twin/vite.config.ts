import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  base: './',
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (
              id.includes('three/examples/jsm/postprocessing') ||
              id.includes('three/examples/jsm/loaders') ||
              id.includes('three/examples/jsm/')
            ) {
              return 'vendor-three-addons'
            }
            if (id.includes('three')) {
              return 'vendor-three-core'
            }
            if (id.includes('echarts') || id.includes('zrender')) {
              return 'vendor-echarts'
            }
            if (id.includes('vue') || id.includes('pinia') || id.includes('lucide-vue-next')) {
              return 'vendor-vue'
            }
          }
          return undefined
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5174,
  },
})
