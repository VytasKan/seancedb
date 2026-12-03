import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * The Kiro Crew dashboard loads only `dist/index.mjs`, so a separate CSS file
 * from library mode would never be applied. Fold emitted CSS into the bundle
 * as a <style> tag injected on load.
 */
function inlineCss(): Plugin {
  return {
    name: 'seancedb-inline-css',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const cssFiles = Object.keys(bundle).filter((f) => f.endsWith('.css'))
      if (cssFiles.length === 0) return
      let css = ''
      for (const f of cssFiles) {
        const asset = bundle[f]
        if (asset.type === 'asset') css += String(asset.source)
        delete bundle[f]
      }
      const inject =
        `(()=>{if(typeof document==='undefined')return;` +
        `const id='seancedb-styles';if(document.getElementById(id))return;` +
        `const s=document.createElement('style');s.id=id;` +
        `s.textContent=${JSON.stringify(css)};document.head.appendChild(s);})();\n`
      for (const chunk of Object.values(bundle)) {
        if (chunk.type === 'chunk' && chunk.isEntry) chunk.code = inject + chunk.code
      }
    },
  }
}

export default defineConfig({
  plugins: [react(), inlineCss()],
  build: {
    lib: {
      entry: 'src/App.tsx',
      formats: ['es'],
      fileName: () => 'index.mjs',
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
