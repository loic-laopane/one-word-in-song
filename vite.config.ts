import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

// Même numéro que l'APK : la CI passe APP_BUILD (= numéro de build, comme versionName « 0.1.<n> »).
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };
const base = pkg.version.split('.').slice(0, 2).join('.');
const version = process.env.APP_BUILD ? `${base}.${process.env.APP_BUILD}` : `${base}-dev`;

export default defineConfig({
  // Chemins relatifs : nécessaire pour la WebView Capacitor et pour un hébergement web dans un sous-dossier.
  base: './',
  define: { __APP_VERSION__: JSON.stringify(version) },
  build: { outDir: 'dist', target: 'es2020' },
  test: { environment: 'node', passWithNoTests: true },
});
