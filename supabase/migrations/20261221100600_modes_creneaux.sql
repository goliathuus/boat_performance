-- Modes renommés (Mode 1 / High / Medium / Low), planning par créneaux et garde-fous.
--
-- Un entraînement suit un planning : une suite de créneaux, chacun avec son mode.
-- Chaque créneau finit au début du suivant (le dernier à la fin de l'entraînement).
-- Chaque changement de mode est programmé chez Solustop avec `at`.
--
-- Garde-fous, pour ne pas faire exploser les points :
--   Mode 1 + High : 6 h au maximum par entraînement (même enveloppe) ;
--   Medium        : 12 h au maximum.
--
-- Pas de zones : la config d'une balise Solustop ne connaît pas de zone. Les zones
-- de l'API (api/zone/*) ne servent qu'aux alertes et aux passages.

alter table public.tracking_modes
  add column budget_group text,     -- modes qui partagent la même limite
  add column budget_hours integer;  -- limite en heures par entraînement (null = aucune)

update public.tracking_modes set label = 'Mode 1', description = 'Départs, manœuvres, analyse fine',
       gps_interval_s = 1, budget_group = 'high', budget_hours = 6, sort = 1 where code = 'course_1s';
update public.tracking_modes set label = 'High', description = 'Régate, parcours',
       gps_interval_s = 5, budget_group = 'high', budget_hours = 6, sort = 2 where code = 'course';
update public.tracking_modes set label = 'Medium', description = 'Entraînement, rythme actuel',
       gps_interval_s = 30, budget_group = 'medium', budget_hours = 12, sort = 3 where code = 'entrainement';
insert into public.tracking_modes (code, label, description, gps_interval_s, movement_gps_on, is_default, is_standby, sort)
values ('low', 'Low', 'Convoyage, attente : peu de points', 300, false, false, false, 4);
update public.tracking_modes set sort = 5 where code = 'veille';

-- ---------------------------------------------------------------------------
-- Planning d'un entraînement
-- ---------------------------------------------------------------------------
create table public.event_segments (
  event_id   uuid not null references public.events (id) on delete cascade,
  starts_at  timestamptz not null,
  mode_code  text not null references public.tracking_modes (code),
  primary key (event_id, starts_at)
);

alter table public.event_segments enable row level security;
create policy event_segments_select on public.event_segments for select to authenticated
  using (exists (select 1 from public.events e where e.id = event_id
                 and (e.owner_id = (select auth.uid()) or (select public.is_admin()))));

-- Entraînements existants : un seul créneau, le mode de l'entraînement.
insert into public.event_segments (event_id, starts_at, mode_code)
select id, starts_at, mode_code from public.events;

-- Heures planifiées par groupe de limite, et dépassements.
create or replace function private.assert_mode_budget(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in
    with s as (
      select seg.mode_code,
             extract(epoch from coalesce(lead(seg.starts_at) over (order by seg.starts_at), e.ends_at) - seg.starts_at) / 3600 as hours
        from public.event_segments seg
        join public.events e on e.id = seg.event_id
       where seg.event_id = p_event_id
    )
    select m.budget_group, max(m.budget_hours) as limit_h, sum(s.hours) as used_h,
           string_agg(distinct m.label, ' + ' order by m.label) as labels
      from s join public.tracking_modes m on m.code = s.mode_code
     where m.budget_group is not null
     group by m.budget_group
  loop
    if r.used_h > r.limit_h + 0.001 then
      raise exception '% : % h au maximum par entraînement (% h prévues)',
        r.labels, r.limit_h, round(r.used_h::numeric, 1);
    end if;
  end loop;
end;
$$;
revoke all on function private.assert_mode_budget(uuid) from public, anon, authenticated;

-- Annule tous les envois encore à venir d'un entraînement.
create or replace function private.cancel_all_scheduled(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_at timestamptz;
begin
  for v_at in
    select distinct apply_at from public.config_commands
     where event_id = p_event_id and status = 'scheduled' and apply_at > now()
  loop
    perform private.cancel_scheduled(p_event_id, v_at);
  end loop;
end;
$$;
revoke all on function private.cancel_all_scheduled(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- create_event : p_segments = [{ "starts_at": "...", "mode_code": "course" }, ...]
-- Sans planning, un seul créneau avec p_mode_code.
-- ---------------------------------------------------------------------------
drop function public.create_event(text, timestamptz, timestamptz, text, jsonb, uuid);

create function public.create_event(
  p_name       text,
  p_starts_at  timestamptz,
  p_ends_at    timestamptz,
  p_mode_code  text,
  p_beacons    jsonb,
  p_owner_id   uuid default null,
  p_segments   jsonb default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner   uuid;
  v_event   uuid;
  v_ids     uuid[];
  v_count   integer;
  v_first   text;
  seg       record;
  v_prev    text;
begin
  if (select auth.uid()) is null then
    raise exception 'Connexion requise';
  end if;
  v_owner := case when public.is_admin() then coalesce(p_owner_id, (select auth.uid())) else (select auth.uid()) end;

  if exists (select 1 from public.profiles where id = (select auth.uid()) and disabled_at is not null) then
    raise exception 'Compte désactivé';
  end if;
  if p_beacons is null or jsonb_typeof(p_beacons) <> 'array' or jsonb_array_length(p_beacons) = 0 then
    raise exception 'Choisis au moins une balise';
  end if;

  -- Planning : par défaut un seul créneau.
  if p_segments is null or jsonb_typeof(p_segments) <> 'array' or jsonb_array_length(p_segments) = 0 then
    p_segments := jsonb_build_array(jsonb_build_object('starts_at', p_starts_at, 'mode_code', p_mode_code));
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_segments) x
     where not exists (select 1 from public.tracking_modes m where m.code = x ->> 'mode_code' and not m.is_standby)
  ) then
    raise exception 'Mode de suivi inconnu';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_segments) x
     where (x ->> 'starts_at')::timestamptz < p_starts_at or (x ->> 'starts_at')::timestamptz >= p_ends_at
  ) then
    raise exception 'Chaque créneau doit commencer pendant l''entraînement';
  end if;
  if not exists (select 1 from jsonb_array_elements(p_segments) x where (x ->> 'starts_at')::timestamptz = p_starts_at) then
    raise exception 'Le premier créneau doit commencer au départ';
  end if;
  select x ->> 'mode_code' into v_first
    from jsonb_array_elements(p_segments) x where (x ->> 'starts_at')::timestamptz = p_starts_at limit 1;

  select array_agg((x ->> 'beacon_id')::uuid) into v_ids from jsonb_array_elements(p_beacons) x;
  select count(*) into v_count
    from public.beacons
   where id = any (v_ids) and owner_id = v_owner and removed_at is null;
  if v_count <> cardinality(v_ids) then
    raise exception 'Une des balises n''appartient pas à ce compte';
  end if;

  insert into public.events (owner_id, name, starts_at, ends_at, mode_code)
  values (v_owner, coalesce(nullif(trim(p_name), ''), 'Entraînement du ' || to_char(p_starts_at, 'DD/MM')),
          p_starts_at, p_ends_at, v_first)
  returning id into v_event;

  -- Créneaux, les modes identiques qui se suivent fusionnés.
  v_prev := null;
  for seg in
    select distinct on ((x ->> 'starts_at')::timestamptz) (x ->> 'starts_at')::timestamptz as at, x ->> 'mode_code' as mode
      from jsonb_array_elements(p_segments) x
     order by (x ->> 'starts_at')::timestamptz
  loop
    if seg.mode is distinct from v_prev then
      insert into public.event_segments (event_id, starts_at, mode_code) values (v_event, seg.at, seg.mode);
      v_prev := seg.mode;
    end if;
  end loop;

  perform private.assert_mode_budget(v_event);

  begin
    insert into public.event_beacons (event_id, beacon_id, display_name, period)
    select v_event,
           (x ->> 'beacon_id')::uuid,
           coalesce(nullif(trim(x ->> 'display_name'), ''), 'Balise ' || coalesce(b.short_number::text, b.serial)),
           tstzrange(p_starts_at, p_ends_at, '[)')
      from jsonb_array_elements(p_beacons) x
      join public.beacons b on b.id = (x ->> 'beacon_id')::uuid;
  exception when exclusion_violation or unique_violation then
    raise exception 'Une des balises est déjà prise sur ces dates';
  end;

  -- Effets externes en dernier : chaque changement de mode, puis la Veille à la fin.
  for seg in select starts_at, mode_code from public.event_segments where event_id = v_event order by starts_at loop
    perform private.schedule_mode(v_event, v_ids, seg.mode_code, seg.starts_at);
  end loop;
  perform private.schedule_mode(v_event, v_ids,
    (select code from public.tracking_modes where is_standby limit 1), p_ends_at);

  return v_event;
end;
$$;

revoke execute on function public.create_event(text, timestamptz, timestamptz, text, jsonb, uuid, jsonb) from public, anon;
grant execute on function public.create_event(text, timestamptz, timestamptz, text, jsonb, uuid, jsonb) to authenticated;

-- Arrêt : Veille immédiate, tous les changements encore prévus annulés.
create or replace function public.stop_event(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.events;
  v_ids   uuid[];
begin
  v_event := private.assert_event_access(p_event_id);
  if v_event.stopped_at is not null or v_event.ends_at <= now() then
    return;
  end if;

  update public.events set stopped_at = greatest(now(), starts_at) where id = p_event_id;
  select array_agg(beacon_id) into v_ids from public.event_beacons where event_id = p_event_id;

  perform private.cancel_all_scheduled(p_event_id);
  perform private.schedule_mode(p_event_id, v_ids,
    (select code from public.tracking_modes where is_standby limit 1), now());
end;
$$;

-- Prolongation : le dernier créneau s'allonge, dans la limite des garde-fous.
create or replace function public.extend_event(p_event_id uuid, p_new_ends_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.events;
  v_ids   uuid[];
begin
  v_event := private.assert_event_access(p_event_id);
  if v_event.stopped_at is not null then
    raise exception 'Cet entraînement est déjà arrêté';
  end if;
  if p_new_ends_at <= greatest(now(), v_event.ends_at) then
    raise exception 'La nouvelle fin doit être après la fin actuelle';
  end if;

  begin
    update public.events set ends_at = p_new_ends_at where id = p_event_id;
  exception
    when check_violation then raise exception 'Un entraînement dure 3 jours au maximum';
    when exclusion_violation then raise exception 'Une des balises est déjà prise sur la nouvelle période';
  end;
  perform private.assert_mode_budget(p_event_id);

  select array_agg(beacon_id) into v_ids from public.event_beacons where event_id = p_event_id;
  perform private.cancel_scheduled(p_event_id, v_event.ends_at);
  perform private.schedule_mode(p_event_id, v_ids,
    (select code from public.tracking_modes where is_standby limit 1), p_new_ends_at);
end;
$$;
