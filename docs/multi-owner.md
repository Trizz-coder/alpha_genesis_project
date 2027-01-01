# Multi-owner list

Alpha Genesis supports more than one owner account. Travis (the primary
owner) controls who is on the list through Render environment variables —
there is deliberately no in-app editor that could lock him out.

## Add an owner

1. In Render → `alpha-genesis-env` Environment Group, set:
   - `OWNER_EMAIL` — primary owner email (Travis). Keep this as-is.
   - `OWNER_EMAILS` — comma-separated additional owner emails, e.g.
     `OWNER_EMAILS="coowner1@example.com, coowner2@example.com"`
2. Save and let Render redeploy.
3. The person signs in (or signs up) with that exact email. Their role
   becomes **owner** on that sign-in — existing accounts included, no
   database edits needed. They will show as `owner` in Owner Analytics
   recent sign-ups.

Matching is case-insensitive and ignores spaces around commas.

## Remove an owner

Take their email out of `OWNER_EMAILS` in Render and redeploy. On their
next sign-in their role returns to `user`. (A session cookie issued while
they were owner stops granting owner access immediately, because owner
checks re-read the env list on every request.)

## What owners can and cannot do

Owners get: owner role/plan (unlimited AI/agent limits), Owner Analytics,
the owners list, and a view of the Swing Bot panel.

Primary owner only (`OWNER_EMAIL`): swing bot controls (run check, kill
switch, resume). The bot currently trades only the primary owner's Kraken
account (`SWING_KRAKEN_*` keys). Per-owner bots — each owner with their
own trade-only Kraken key and cycle — are a later phase.

Nobody gets withdrawal access through the app: Kraken keys used by Alpha
Genesis are trade-only (no withdraw/deposit/earn permissions).

## Fallback

If neither `OWNER_EMAIL` nor `OWNER_EMAILS` is set, the historical
default owner email in `server/owners.ts` applies, so existing
deployments keep working unchanged. Setting `OWNER_EMAIL` in Render to
Travis's email is still recommended so ownership does not depend on a
code default.
