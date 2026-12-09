/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_ANON_KEY?: string
  readonly VITE_ALLOW_LOCAL?: string
  /**
   * Which app to build: `owner` (default when absent) or `vendeur` for the
   * linked shop's restricted surface. Read at call time by `src/lib/role.ts`.
   */
  readonly VITE_ROLE?: string
  /** Default UI language of the vendeur build (`fr` when absent). */
  readonly VITE_DEFAULT_LANGUAGE?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
