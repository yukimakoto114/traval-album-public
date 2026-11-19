import { build } from 'vite'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '../..')

await build({
  root: ROOT,
  logLevel: 'error',
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    write: false,
    minify: false,
    outDir: 'dist-debug',
    rollupOptions: {
      input: { showcase: path.join(ROOT, 'showcase.html') },
    },
  },
})

const out = []
// write:false 时不落盘，改用二次构建落盘到临时目录
await build({
  root: ROOT,
  logLevel: 'error',
  build: {
    minify: false,
    outDir: 'dist-debug',
    emptyOutDir: true,
    rollupOptions: {
      input: { showcase: path.join(ROOT, 'showcase.html') },
    },
  },
})
console.log('built to dist-debug')
