-- Drahmi — correction traçable d'une vente saisie par erreur.
-- Run this file once in the Supabase SQL editor, before deploying the app
-- version that sends `cancel_kind`. Safe to re-run.
--
-- null       = annulation classique (retour / remboursement) : un mouvement de
--              caisse a été écrit, le paiement reste dans la caisse. C'est le
--              comportement historique, y compris pour les anciennes lignes.
-- 'refund'   = identique, explicitement typé.
-- 'mistake'  = vente saisie par erreur : elle sort des bilans et de la caisse,
--              aucun mouvement n'est créé, la vente reste dans le Journal comme
--              trace et peut être rétablie.

alter table public.sales
  add column if not exists cancel_kind text
  check (cancel_kind in ('refund', 'mistake'));

comment on column public.sales.cancel_kind is
  'refund = retour avec mouvement de caisse ; mistake = suppression pour erreur de saisie, sans mouvement de caisse.';
