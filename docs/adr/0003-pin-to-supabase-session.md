# Code à 7 chiffres → session Supabase mono-boutique

L'accès est un code à 7 chiffres, comme un code de téléphone. En local, `LocalDevAdapter` compare `1234567`. En production, `/api/verify-pin` vérifie un hash PBKDF2 (210 000 itérations, sel par code) et, en cas de succès, se connecte au compte Supabase unique côté serveur pour renvoyer une vraie session. Le navigateur ne détient jamais le mot de passe Supabase, seulement le hash du code côté serveur et un refresh token.

**Conséquences :** un seul compte boutique, RLS `shop_id = auth.uid()` partout, aucune inscription publique ; changer le code = régénérer le hash et redéployer Vercel ; sept chiffres = 10 millions de combinaisons, protégé par rate-limit (6 essais/min) et PBKDF2.

## Options considérées

- Supabase magic link/email : rejeté, le frère n'utilise pas d'email au comptoir.
- PIN + mot de passe : rejeté, deux secrets à retenir pour un utilisateur non technique.
