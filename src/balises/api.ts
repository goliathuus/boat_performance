/**
 * Accès aux données du produit balises Solustop (projet Supabase balises-solustop).
 * Les points des balises ne sont jamais stockés : ils sont lus chez Soluweb
 * par les RPC get_event_points / public_get_event_points.
 */
import { supabase } from '@/lib/supabase';
import type { TrackPoint } from '@/domain/types';

export type Role = 'admin' | 'coach';

export interface Profile {
  id: string;
  role: Role;
  club_name: string;
  coach_name: string;
  email: string | null;
  disabled_at: string | null;
  created_at: string;
}

export interface Beacon {
  id: string;
  solustop_account_id: string;
  serial: string;
  solustop_mobile_id: number;
  solustop_system_id: number | null;
  short_number: number | null;
  owner_id: string | null;
  removed_at: string | null;
  created_at: string;
}

export interface TrackingMode {
  code: string;
  label: string;
  description: string;
  gps_interval_s: number | null;
  movement_gps_on: boolean;
  is_default: boolean;
  is_standby: boolean;
  sort: number;
  /** Modes qui partagent la même limite d'heures (ex. High). */
  budget_group: string | null;
  /** Heures au maximum par entraînement pour ce groupe (null = aucune limite). */
  budget_hours: number | null;
  /** Seulement dans « Personnaliser par créneaux » (Ultra High) : jamais choisi d'office. */
  planner_only: boolean;
}

/** Un créneau du planning : il dure jusqu'au début du suivant (ou la fin de l'entraînement). */
export interface Segment {
  starts_at: string;
  mode_code: string;
}

/** Heures planifiées par groupe de limite, et dépassements. */
export function modeBudget(
  segments: Array<{ start: number; mode: string }>,
  endMs: number,
  modes: TrackingMode[]
): Array<{ group: string; labels: string; used: number; limit: number; over: boolean }> {
  const sorted = [...segments].sort((a, b) => a.start - b.start);
  const used = new Map<string, number>();
  sorted.forEach((seg, i) => {
    const m = modes.find((x) => x.code === seg.mode);
    if (!m?.budget_group) return;
    const end = i + 1 < sorted.length ? sorted[i + 1].start : endMs;
    used.set(m.budget_group, (used.get(m.budget_group) ?? 0) + Math.max(0, end - seg.start) / 3600_000);
  });
  const groups = [...new Set(modes.filter((m) => m.budget_group).map((m) => m.budget_group!))];
  return groups.map((g) => {
    const ms = modes.filter((m) => m.budget_group === g);
    const limit = Math.max(...ms.map((m) => m.budget_hours ?? Infinity));
    const u = used.get(g) ?? 0;
    return { group: g, labels: ms.map((m) => m.label).join(' + '), used: u, limit, over: u > limit + 0.001 };
  });
}

/** Configuration Solustop d'un mode, lue en direct (masques de réveil GPS et GSM). */
export interface ModeConfig {
  mode_code: string;
  preset_id: number;
  preset_name: string | null;
  gps: Array<{ mask: number; interval: number }> | null;
  gsm: Array<{ mask: number; interval: number }> | null;
  /** Calendrier de réveil : 576 pas de 2,5 min par jour (ou 96 pas de 15 min par semaine), 1 = actif. */
  gps_cal: { val: number[]; weekly: boolean; offset: number } | null;
  gsm_cal: { val: number[]; weekly: boolean; offset: number } | null;
}

export async function getModeConfigs(): Promise<ModeConfig[]> {
  const { data, error } = await supabase.rpc('get_mode_configs');
  if (error) fail('Lecture des configurations Solustop', error);
  return (data ?? []) as ModeConfig[];
}

export async function listEventSegments(eventId: string): Promise<Segment[]> {
  const { data, error } = await supabase
    .from('event_segments')
    .select('starts_at, mode_code')
    .eq('event_id', eventId)
    .order('starts_at');
  if (error) fail('Lecture du planning', error);
  return (data ?? []) as Segment[];
}

export interface EventRow {
  id: string;
  owner_id: string;
  name: string;
  starts_at: string;
  ends_at: string;
  mode_code: string;
  share_token: string;
  stopped_at: string | null;
  created_at: string;
}

export interface EventBeaconRow {
  id: string;
  event_id: string;
  beacon_id: string;
  display_name: string;
  created_at: string;
}

export interface ConfigCommand {
  id: string;
  event_id: string | null;
  beacon_id: string;
  mode_code: string;
  apply_at: string;
  status: 'pending' | 'scheduled' | 'applied' | 'failed' | 'cancelled';
  /** Heure à laquelle Solustop a transmis la config à la balise. */
  applied_at: string | null;
  response: Record<string, unknown> | null;
  created_at: string;
}

export type EventStatus = 'active' | 'upcoming' | 'expired';

export function effectiveEnd(e: Pick<EventRow, 'ends_at' | 'stopped_at'>): Date {
  const end = new Date(e.ends_at);
  if (e.stopped_at) {
    const stop = new Date(e.stopped_at);
    return stop < end ? stop : end;
  }
  return end;
}

export function eventStatus(e: Pick<EventRow, 'starts_at' | 'ends_at' | 'stopped_at'>, now = new Date()): EventStatus {
  if (now < new Date(e.starts_at)) return 'upcoming';
  if (now >= effectiveEnd(e)) return 'expired';
  return 'active';
}

function fail(what: string, error: { message: string } | null): never {
  throw new Error(`${what} : ${error?.message ?? 'erreur inconnue'}`);
}

// ---------------------------------------------------------------------------
// Compte connecté
// ---------------------------------------------------------------------------
export async function getMyProfile(): Promise<Profile | null> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data, error } = await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (error) fail('Lecture du profil', error);
  return data as Profile | null;
}

// ---------------------------------------------------------------------------
// Entraîneur et admin
// ---------------------------------------------------------------------------
export async function listModes(): Promise<TrackingMode[]> {
  const { data, error } = await supabase.from('tracking_modes').select('*').order('sort');
  if (error) fail('Lecture des modes', error);
  return (data ?? []) as TrackingMode[];
}

/** Balises du parc visibles (les siennes pour un entraîneur, toutes pour l'admin). */
export async function listBeacons(opts: { includeRemoved?: boolean } = {}): Promise<Beacon[]> {
  let q = supabase.from('beacons').select('*').order('short_number', { ascending: true, nullsFirst: false }).order('serial');
  if (!opts.includeRemoved) q = q.is('removed_at', null);
  const { data, error } = await q;
  if (error) fail('Lecture des balises', error);
  return (data ?? []) as Beacon[];
}

export async function listEvents(): Promise<EventRow[]> {
  const { data, error } = await supabase.from('events').select('*').order('starts_at', { ascending: false });
  if (error) fail('Lecture des entraînements', error);
  return (data ?? []) as EventRow[];
}

export async function getEvent(id: string): Promise<EventRow | null> {
  const { data, error } = await supabase.from('events').select('*').eq('id', id).maybeSingle();
  if (error) fail('Lecture de l’entraînement', error);
  return data as EventRow | null;
}

/** Toutes les participations visibles, les plus récentes d'abord. */
export async function listEventBeacons(eventIds?: string[]): Promise<EventBeaconRow[]> {
  let q = supabase
    .from('event_beacons')
    .select('id, event_id, beacon_id, display_name, created_at')
    .order('created_at', { ascending: false });
  if (eventIds) q = q.in('event_id', eventIds);
  const { data, error } = await q;
  if (error) fail('Lecture des participations', error);
  return (data ?? []) as EventBeaconRow[];
}

export async function listConfigCommands(eventId: string): Promise<ConfigCommand[]> {
  // Fait d'abord suivre l'historique Solustop (reçu ou pas) ; sans bloquer si Solustop ne répond pas.
  await supabase.rpc('refresh_config_commands', { p_event_id: eventId });
  const { data, error } = await supabase
    .from('config_commands')
    .select('*')
    .eq('event_id', eventId)
    .order('created_at');
  if (error) fail('Lecture des envois de configuration', error);
  return (data ?? []) as ConfigCommand[];
}

export async function createEvent(input: {
  name: string;
  startsAt: Date;
  endsAt: Date;
  modeCode: string;
  beacons: Array<{ beacon_id: string; display_name: string }>;
  ownerId?: string;
  /** Planning par créneaux ; sans lui, un seul créneau avec modeCode. */
  segments?: Array<{ startsAt: Date; modeCode: string }>;
}): Promise<string> {
  const { data, error } = await supabase.rpc('create_event', {
    p_name: input.name,
    p_starts_at: input.startsAt.toISOString(),
    p_ends_at: input.endsAt.toISOString(),
    p_mode_code: input.modeCode,
    p_beacons: input.beacons,
    p_owner_id: input.ownerId ?? null,
    p_segments: input.segments
      ? input.segments.map((x) => ({ starts_at: x.startsAt.toISOString(), mode_code: x.modeCode }))
      : null,
  });
  if (error) fail('Lancement', error);
  return data as string;
}

export async function stopEvent(eventId: string): Promise<void> {
  const { error } = await supabase.rpc('stop_event', { p_event_id: eventId });
  if (error) fail('Arrêt', error);
}

export async function extendEvent(eventId: string, newEnd: Date): Promise<void> {
  const { error } = await supabase.rpc('extend_event', { p_event_id: eventId, p_new_ends_at: newEnd.toISOString() });
  if (error) fail('Prolongation', error);
}

/** Nouvelle heure de fin, plus tôt ou plus tard (3 jours maximum au total). */
export async function setEventEnd(eventId: string, newEnd: Date): Promise<void> {
  const { error } = await supabase.rpc('set_event_end', { p_event_id: eventId, p_new_ends_at: newEnd.toISOString() });
  if (error) fail('Changement de fin', error);
}

/** Ajoute des balises à un entraînement pas encore terminé ; elles reçoivent le planning restant. */
export async function addEventBeacons(eventId: string, beacons: Array<{ beacon_id: string; display_name: string }>): Promise<void> {
  const { error } = await supabase.rpc('add_event_beacons', { p_event_id: eventId, p_beacons: beacons });
  if (error) fail('Ajout des balises', error);
}

/** Retire une balise : envois annulés, Veille tout de suite si l'entraînement a commencé. */
export async function removeEventBeacon(eventBeaconId: string): Promise<void> {
  const { error } = await supabase.rpc('remove_event_beacon', { p_event_beacon_id: eventBeaconId });
  if (error) fail('Retrait de la balise', error);
}

/** Supprime un entraînement (envois annulés, balises en Veille s'il avait commencé). */
export async function deleteEvent(eventId: string): Promise<void> {
  const { error } = await supabase.rpc('delete_event', { p_event_id: eventId });
  if (error) fail('Suppression', error);
}

export async function renameEvent(eventId: string, name: string): Promise<void> {
  const { error } = await supabase.from('events').update({ name }).eq('id', eventId);
  if (error) fail('Renommage', error);
}

export async function renameEventBeacon(eventBeaconId: string, displayName: string): Promise<void> {
  const { error } = await supabase.from('event_beacons').update({ display_name: displayName }).eq('id', eventBeaconId);
  if (error) fail('Renommage', error);
}

export interface BeaconStatus {
  beacon_id: string;
  battery: number | null;
  battery_at: string | null;
  last_contact: string | null;
  last_fix_at: string | null;
  lat: number | null;
  lon: number | null;
  /** Nom de la config active chez Solustop. */
  config_name: string | null;
  /** Notre mode correspondant (null si la config a été posée hors de l'app). */
  mode_code: string | null;
  /** Prochain changement de mode programmé par l'app. */
  next_mode_code: string | null;
  next_mode_at: string | null;
}

/** Batterie et dernier contact des balises visibles, lus en direct chez Solustop. */
export async function getBeaconsStatus(): Promise<Map<string, BeaconStatus>> {
  const { data, error } = await supabase.rpc('get_beacons_status');
  if (error) fail('Lecture de l’état des balises', error);
  return new Map(((data ?? []) as BeaconStatus[]).map((s) => [s.beacon_id, s]));
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------
export async function listProfiles(): Promise<Profile[]> {
  const { data, error } = await supabase.from('profiles').select('*').order('club_name');
  if (error) fail('Lecture des comptes', error);
  return (data ?? []) as Profile[];
}

export async function updateProfile(id: string, patch: Partial<Pick<Profile, 'club_name' | 'coach_name' | 'disabled_at' | 'role'>>): Promise<void> {
  const { error } = await supabase.from('profiles').update(patch).eq('id', id);
  if (error) fail('Mise à jour du compte', error);
}

/** Crée le compte d'un client et lui envoie l'e-mail d'accès (Edge Function admin-invite). */
export async function inviteClient(input: { email: string; club_name: string; coach_name: string }): Promise<void> {
  const { data, error } = await supabase.functions.invoke('admin-invite', {
    body: { ...input, redirect_to: window.location.origin },
  });
  if (error) {
    let message = error.message;
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx) message = ((await ctx.json()) as { error?: string }).error ?? message;
    } catch {
      /* corps illisible : message générique */
    }
    throw new Error(`Invitation : ${message}`);
  }
  if (data && (data as { error?: string }).error) throw new Error(`Invitation : ${(data as { error: string }).error}`);
}

export interface SolustopAccount {
  id: string;
  name: string;
  api_client: string;
}

export async function listSolustopAccounts(): Promise<SolustopAccount[]> {
  const { data, error } = await supabase.from('solustop_accounts').select('id, name, api_client').order('name');
  if (error) fail('Lecture des comptes Solustop', error);
  return (data ?? []) as SolustopAccount[];
}

export interface SolustopBeacon {
  serial: string;
  solustop_mobile_id: number;
  solustop_system_id: number | null;
  beacon_id: string | null;
}

export async function listSolustopBeacons(accountId: string): Promise<SolustopBeacon[]> {
  const { data, error } = await supabase.rpc('admin_list_solustop_beacons', { p_account: accountId });
  if (error) fail('Lecture des balises chez Solustop', error);
  return (data ?? []) as SolustopBeacon[];
}

export async function addBeacon(input: {
  solustop_account_id: string;
  serial: string;
  solustop_mobile_id: number;
  solustop_system_id: number | null;
  short_number: number | null;
  owner_id: string | null;
}): Promise<void> {
  // Une balise retirée puis rajoutée retrouve sa fiche (et son historique).
  const { data: existing } = await supabase
    .from('beacons')
    .select('id')
    .eq('solustop_account_id', input.solustop_account_id)
    .eq('solustop_mobile_id', input.solustop_mobile_id)
    .maybeSingle();
  const { error } = existing
    ? await supabase.from('beacons').update({ ...input, removed_at: null }).eq('id', existing.id)
    : await supabase.from('beacons').insert(input);
  if (error) fail('Ajout de la balise', error);
}

export async function updateBeacon(id: string, patch: Partial<Pick<Beacon, 'owner_id' | 'short_number' | 'removed_at'>>): Promise<void> {
  const { error } = await supabase.from('beacons').update(patch).eq('id', id);
  if (error) fail('Mise à jour de la balise', error);
}

// ---------------------------------------------------------------------------
// Lien public (sans compte) et lecture des points
// ---------------------------------------------------------------------------
export interface PublicEvent {
  id: string;
  name: string;
  starts_at: string;
  ends_at: string;
  mode: string;
  beacons: Array<{ id: string; display_name: string }>;
  tracks: Array<{ id: string; display_name: string }>;
}

export async function getPublicEvent(token: string): Promise<PublicEvent | null> {
  const { data, error } = await supabase.rpc('public_get_event', { p_token: token });
  if (error) fail('Lecture de l’entraînement', error);
  return (data as PublicEvent | null) ?? null;
}

/** Une ligne par bateau, ses points en tableau compact [t_ms, lat, lon, vitesse, cap]. */
interface TrackRow {
  id: string;
  points: Array<[number, number, number, number | null, number | null]>;
}

function toTrackPoints(rows: TrackRow[], speedFactor: number): Map<string, TrackPoint[]> {
  const out = new Map<string, TrackPoint[]>();
  for (const row of rows) {
    out.set(
      row.id,
      (row.points ?? []).map(([t, lat, lon, speed, course]) => {
        const point: TrackPoint = { t, lat, lon };
        if (speed != null) point.sog = speed * speedFactor;
        if (course != null) point.cog = course;
        return point;
      })
    );
  }
  return out;
}

/** Points des balises lus chez Soluweb, groupés par participation (id = event_beacon_id). */
export async function getPublicEventPoints(token: string, since?: Date): Promise<Map<string, TrackPoint[]>> {
  const { data, error } = await supabase.rpc('public_get_event_tracks', {
    p_token: token,
    p_since: since ? since.toISOString() : null,
  });
  if (error) fail('Lecture des positions', error);
  const rows = ((data ?? []) as Array<{ event_beacon_id: string; points: TrackRow['points'] }>).map((r) => ({
    id: r.event_beacon_id,
    points: r.points,
  }));
  return toTrackPoints(rows, 1 / 1.852); // km/h → nœuds
}

/** Traces importées par fichier (vitesse déjà en nœuds). */
export async function getPublicImportedPoints(token: string): Promise<Map<string, TrackPoint[]>> {
  const { data, error } = await supabase.rpc('public_get_imported_tracks', { p_token: token });
  if (error) fail('Lecture des traces importées', error);
  const rows = ((data ?? []) as Array<{ track_id: string; points: TrackRow['points'] }>).map((r) => ({
    id: r.track_id,
    points: r.points,
  }));
  return toTrackPoints(rows, 1);
}

export function publicEventUrl(token: string): string {
  return `${window.location.origin}/public/${token}`;
}
