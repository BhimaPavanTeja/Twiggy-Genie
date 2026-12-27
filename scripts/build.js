import './seed.js'
import { build } from 'esbuild'
import { copyFile } from 'node:fs/promises'
for (const name of ['dm-sans', 'bricolage-grotesque']) {
  await copyFile(
    'node_modules/@fontsource-variable/' + name + '/files/' + name + '-latin-wght-normal.woff2',
    'public/' + name + '.woff2',
  )
  await copyFile(
    'node_modules/@fontsource-variable/' + name + '/LICENSE',
    'public/' + name + '-license.txt',
  )
}
await build({
  entryPoints: ['web/main.jsx'],
  bundle: true,
  minify: true,
  outfile: 'public/app.js',
  define: { 'process.env.NODE_ENV': '"production"' },
})

// A static bundle alone cannot establish that the deployed commerce API works.
if (process.env.VERCEL_ENV === 'production') {
  await import('./smoke.js')
}
