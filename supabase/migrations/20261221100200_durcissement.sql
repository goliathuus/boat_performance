-- Corrections signalées par l'analyse de sécurité Supabase.

-- Chemin de recherche fixé.
alter function public.event_effective_end(public.events) set search_path = '';

-- Déclencheur interne : jamais appelable par l'API.
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- is_admin sert aux règles d'accès des connectés ; inutile sans compte.
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;
