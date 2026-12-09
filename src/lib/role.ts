export type AppRole = 'owner' | 'vendeur'

/**
 * Which application this build is.
 *
 * Evaluated at call time (never cached at module load) so tests can switch
 * roles with `vi.stubEnv('VITE_ROLE', 'vendeur')`. The default is `owner`: a
 * missing or mistyped variable can only ever produce the full application,
 * never a locked-down one.
 */
export function appRole(): AppRole {
  return import.meta.env.VITE_ROLE === 'vendeur' ? 'vendeur' : 'owner'
}

export function isVendeur(): boolean {
  return appRole() === 'vendeur'
}

export function isOwner(): boolean {
  return appRole() === 'owner'
}
