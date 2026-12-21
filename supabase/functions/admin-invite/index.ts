// Crée le compte d'un client (club / entraîneur) et lui envoie l'e-mail d'accès.
// Réservé à l'admin. Appel rare (une fois par client) : pas d'enjeu de quota.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'Méthode non autorisée' });

  const url = Deno.env.get('SUPABASE_URL')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

  // Qui appelle ?
  const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: caller, error: callerError } = await admin.auth.getUser(jwt);
  if (callerError || !caller.user) return reply(401, { error: 'Connexion requise' });

  const { data: profile } = await admin
    .from('profiles')
    .select('role, disabled_at')
    .eq('id', caller.user.id)
    .maybeSingle();
  if (!profile || profile.role !== 'admin' || profile.disabled_at) return reply(403, { error: 'Réservé à l’admin' });

  let body: { email?: string; club_name?: string; coach_name?: string; redirect_to?: string };
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: 'Requête illisible' });
  }
  const email = (body.email ?? '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return reply(400, { error: 'Adresse e-mail invalide' });

  const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
    data: { club_name: (body.club_name ?? '').trim(), coach_name: (body.coach_name ?? '').trim() },
    redirectTo: body.redirect_to || undefined,
  });
  if (error) {
    const already = /already|registered|exists/i.test(error.message);
    return reply(already ? 409 : 400, { error: already ? 'Un compte existe déjà pour cette adresse' : error.message });
  }
  return reply(200, { id: data.user?.id });
});
