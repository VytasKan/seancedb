import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    lib: {
      entry: 'src/App.tsx',
      formats: ['es'],
      fileName: 'index',
    },
    rollupOptions: {
      // These are provided by the Kiro Crew host at runtime — do not bundle them
      external: [
        'react',
        'react-dom',
        'react/jsx-runtime',
        'lucide-react',
        /^@kirocrew\/app-sdk/,
      ],
    },
  },
})
