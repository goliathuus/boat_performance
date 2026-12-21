-- Produit balises Solustop : schéma de base.
-- Projet Supabase : balises-solustop (cnzxmcwjypfehedjquzt).
-- Les points des balises ne sont PAS stockés ici : ils sont lus chez Soluweb à la demande.
-- Seules les traces importées par fichier (CSV) ont leurs points en base.

create extension if not exists btree_gist with schema extensions;

-- ---------------------------------------------------------------------------
-- Comptes : un compte client = un club = un entraîneur. L'admin, c'est nous.
-- ---------------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  role        text not null default 'coach' check (role in ('admin', 'coach')),
  club_name   text not null default '',
  coach_name  text not null default '',
  email       text,
  disabled_at timestamptz,
  created_at  timestamptz not null default now()
);

-- Vrai si l'utilisateur connecté est admin (et actif).
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'admin' and disabled_at is null
  );
$$;

-- ---------------------------------------------------------------------------
-- Comptes Solustop : un seul pour l'instant (maisondesskippers), mais le modèle
-- en accepte plusieurs. La clé API est dans Vault, jamais dans une table lisible.
-- ---------------------------------------------------------------------------
create table public.solustop_accounts (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  api_client      text not null,
  vault_secret_id uuid not null,          -- vault.secrets.id de la clé API
  created_at      timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Parc de balises. Identifiées par leur numéro de série ; le nom affiché
-- n'appartient pas à la balise, il est choisi à chaque événement.
-- ---------------------------------------------------------------------------
create table public.beacons (
  id                  uuid primary key default gen_random_uuid(),
  solustop_account_id uuid not null references public.solustop_accounts (id),
  serial              text not null unique,          -- ex. SK06.82-625-2948-9
  solustop_mobile_id  bigint not null,               -- identifiant « mobile » Solustop
  solustop_system_id  bigint,                        -- identifiant « système » (pour la config)
  short_number        integer,                       -- numéro écrit sur la balise
  owner_id            uuid references public.profiles (id),  -- client à qui elle est attribuée
  removed_at          timestamptz,                   -- retirée du parc (garde l'historique)
  created_at          timestamptz not null default now(),
  unique (solustop_account_id, solustop_mobile_id)
);
create index beacons_owner_idx on public.beacons (owner_id) where removed_at is null;

-- ---------------------------------------------------------------------------
-- Modes de suivi (« profils »). Chaque mode correspond à une configuration
-- enregistrée chez Solustop (preset), par compte Solustop.
-- ---------------------------------------------------------------------------
create table public.tracking_modes (
  code              text primary key,
  label             text not null,
  description       text not null default '',
  gps_interval_s    integer,               -- informatif (affichage, estimation)
  movement_gps_on   boolean not null default false,  -- case « Mouvement 1 »
  is_default        boolean not null default false,
  is_standby        boolean not null default false,  -- le mode Veille de fin d'événement
  sort              integer not null default 0
);

insert into public.tracking_modes (code, label, description, gps_interval_s, movement_gps_on, is_default, is_standby, sort) values
  ('course_1s',    'Course 1 s',    'Départs, manœuvres, analyse fine',           1,    true,  false, false, 1),
  ('course',       'Course',        'Régate',                                      5,    true,  false, false, 2),
  ('entrainement', 'Entraînement',  'Journée d''entraînement, rythme actuel',     30,   false, true,  false, 3),
  ('veille',       'Veille',        'Hors événement, économie de points et de batterie', null, false, false, true, 4);

create table public.tracking_mode_presets (
  mode_code           text not null references public.tracking_modes (code),
  solustop_account_id uuid not null references public.solustop_accounts (id),
  solustop_preset_id  bigint not null,
  primary key (mode_code, solustop_account_id)
);

-- ---------------------------------------------------------------------------
-- Événements (entraînements). 3 jours maximum.
-- ---------------------------------------------------------------------------
create table public.events (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references public.profiles (id),
  name         text not null,
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  mode_code    text not null references public.tracking_modes (code),
  share_token  text not null unique default encode(extensions.gen_random_bytes(12), 'hex'),
  stopped_at   timestamptz,                -- arrêt anticipé
  created_by   uuid not null default auth.uid() references public.profiles (id),
  created_at   timestamptz not null default now(),
  constraint events_period_valid check (ends_at > starts_at),
  constraint events_max_3_days  check (ends_at - starts_at <= interval '3 days')
);
create index events_owner_idx on public.events (owner_id, starts_at desc);

-- Fin effective : l'arrêt anticipé s'il y en a un, sinon la fin prévue.
create or replace function public.event_effective_end(e public.events)
returns timestamptz
language sql
immutable
as $$ select least(e.ends_at, coalesce(e.stopped_at, e.ends_at)); $$;

-- ---------------------------------------------------------------------------
-- Participations : une balise dans un événement, avec le nom affiché pour cet
-- événement. C'est l'équivalent d'une « session » pour la carto.
-- La période est recopiée ici pour interdire qu'une balise soit dans deux
-- événements qui se chevauchent.
-- ---------------------------------------------------------------------------
create table public.event_beacons (
  id            uuid primary key default gen_random_uuid(),
  event_id      uuid not null references public.events (id) on delete cascade,
  beacon_id     uuid not null references public.beacons (id),
  display_name  text not null,
  period        tstzrange not null,
  created_at    timestamptz not null default now(),
  unique (event_id, beacon_id),
  constraint event_beacons_no_overlap exclude using gist (beacon_id with =, period with &&)
);
create index event_beacons_event_idx on public.event_beacons (event_id);

create or replace function public.sync_event_beacon_period()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.event_beacons
     set period = tstzrange(new.starts_at, public.event_effective_end(new), '[)')
   where event_id = new.id;
  return new;
end;
$$;

create trigger events_sync_period
after update of starts_at, ends_at, stopped_at on public.events
for each row execute function public.sync_event_beacon_period();

-- ---------------------------------------------------------------------------
-- Envois de configuration aux balises (mode au début, Veille à la fin).
-- ---------------------------------------------------------------------------
create table public.config_commands (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid references public.events (id) on delete set null,
  beacon_id   uuid not null references public.beacons (id),
  mode_code   text not null references public.tracking_modes (code),
  apply_at    timestamptz not null,
  status      text not null default 'pending' check (status in ('pending', 'scheduled', 'failed', 'cancelled')),
  response    jsonb,
  created_at  timestamptz not null default now()
);
create index config_commands_event_idx on public.config_commands (event_id);

-- ---------------------------------------------------------------------------
-- Traces importées par fichier (CSV) : les seuls points stockés chez nous.
-- ---------------------------------------------------------------------------
create table public.imported_tracks (
  id            uuid primary key default gen_random_uuid(),
  event_id      uuid not null references public.events (id) on delete cascade,
  display_name  text not null,
  created_at    timestamptz not null default now()
);

create table public.imported_points (
  track_id  uuid not null references public.imported_tracks (id) on delete cascade,
  ts        timestamptz not null,
  lat       double precision not null,
  lon       double precision not null,
  speed     double precision,
  heading   double precision,
  primary key (track_id, ts)
);

-- ---------------------------------------------------------------------------
-- Profil créé automatiquement à la création d'un utilisateur.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, club_name, coach_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'club_name', ''),
    coalesce(new.raw_user_meta_data ->> 'coach_name', '')
  );
  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Sécurité (RLS). L'entraîneur voit ses balises et ses événements ; l'admin
-- voit et modifie tout. Le public passe uniquement par les RPC à jeton.
-- ---------------------------------------------------------------------------
alter table public.profiles               enable row level security;
alter table public.solustop_accounts      enable row level security;
alter table public.beacons                enable row level security;
alter table public.tracking_modes         enable row level security;
alter table public.tracking_mode_presets  enable row level security;
alter table public.events                 enable row level security;
alter table public.event_beacons          enable row level security;
alter table public.config_commands        enable row level security;
alter table public.imported_tracks        enable row level security;
alter table public.imported_points        enable row level security;

-- profiles
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));
create policy profiles_admin_write on public.profiles for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- solustop_accounts / presets : admin seulement (la clé n'est jamais ici)
create policy solustop_accounts_admin on public.solustop_accounts for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy tracking_mode_presets_admin on public.tracking_mode_presets for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- tracking_modes : lisibles par tous les connectés
create policy tracking_modes_read on public.tracking_modes for select to authenticated using (true);

-- beacons : l'entraîneur lit les siennes ; l'admin gère tout
create policy beacons_select on public.beacons for select to authenticated
  using (owner_id = (select auth.uid()) or (select public.is_admin()));
create policy beacons_admin_write on public.beacons for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- events : l'entraîneur lit les siens ; l'écriture passe par les RPC
create policy events_select on public.events for select to authenticated
  using (owner_id = (select auth.uid()) or (select public.is_admin()));
create policy events_update_name on public.events for update to authenticated
  using (owner_id = (select auth.uid()) or (select public.is_admin()))
  with check (owner_id = (select auth.uid()) or (select public.is_admin()));

-- event_beacons : lecture par le propriétaire de l'événement ; renommage autorisé
create policy event_beacons_select on public.event_beacons for select to authenticated
  using (exists (select 1 from public.events e where e.id = event_id
                 and (e.owner_id = (select auth.uid()) or (select public.is_admin()))));
create policy event_beacons_rename on public.event_beacons for update to authenticated
  using (exists (select 1 from public.events e where e.id = event_id
                 and (e.owner_id = (select auth.uid()) or (select public.is_admin()))))
  with check (exists (select 1 from public.events e where e.id = event_id
                 and (e.owner_id = (select auth.uid()) or (select public.is_admin()))));

-- config_commands : lecture seule (admin et propriétaire)
create policy config_commands_select on public.config_commands for select to authenticated
  using ((select public.is_admin()) or exists (select 1 from public.events e where e.id = event_id
                 and e.owner_id = (select auth.uid())));

-- imported_tracks / points : propriétaire de l'événement et admin
create policy imported_tracks_all on public.imported_tracks for all to authenticated
  using (exists (select 1 from public.events e where e.id = event_id
                 and (e.owner_id = (select auth.uid()) or (select public.is_admin()))))
  with check (exists (select 1 from public.events e where e.id = event_id
                 and (e.owner_id = (select auth.uid()) or (select public.is_admin()))));
create policy imported_points_all on public.imported_points for all to authenticated
  using (exists (select 1 from public.imported_tracks t join public.events e on e.id = t.event_id
                 where t.id = track_id and (e.owner_id = (select auth.uid()) or (select public.is_admin()))))
  with check (exists (select 1 from public.imported_tracks t join public.events e on e.id = t.event_id
                 where t.id = track_id and (e.owner_id = (select auth.uid()) or (select public.is_admin()))));
