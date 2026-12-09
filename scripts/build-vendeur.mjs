#!/usr/bin/env node
/**
 * Builds the vendeur application (linked shop) into `dist/`.
 *
 * The role is a build-time flag: the vendeur bundle must never render the
 * owner's money surfaces, so `VITE_ROLE=vendeur` is set here (cross-platform,
 * no shell-specific `VAR=value` prefix) and read by `src/lib/role.ts`.
 *
 * Usage: npm run build:vendeur
 */
import process from 'node:process'

import { build } from 'vite'

process.env.VITE_ROLE = 'vendeur'

console.log('[vendeur] building with VITE_ROLE=vendeur')
await build()
console.log('[vendeur] done — dist/ now serves the linked-shop application')
