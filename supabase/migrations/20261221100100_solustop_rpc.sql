-- Produit balises Solustop : appels à l'API Solustop depuis la base.
--
-- Pourquoi en SQL et pas en Edge Function : le plan gratuit limite les Edge
-- Functions à 500 000 appels/mois, alors que les RPC (API REST) ne sont pas
-- comptées à l'appel. La carte en direct interroge souvent ; elle passe donc
-- par ces RPC. La clé API reste dans Vault et ne sort jamais de la base.

create extension if not exists http with schema extensions;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Colonnes modifiables directement par l'entraîneur : seulement les noms.
-- Les dates et le mode passent par les RPC (qui pilotent les balises).
-- ---------------------------------------------------------------------------
revoke insert, update, delete on public.events from anon, authenticated;
grant update (name) on public.events to authenticated;
revoke insert, update, delete on public.event_beacons from anon, authenticated;
grant update (display_name) on public.event_beacons to authenticated;
revoke insert, update, delete on public.config_commands from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Appel générique à l'API Solustop.
-- p_params : objet JSON ; un tableau devient « cle[]=v1&cle[]=v2 », un objet
-- est envoyé en texte JSON. Identifiants toujours dans l'URL.
-- ---------------------------------------------------------------------------
create or replace function private.solustop_query(p jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(string_agg(part, '&'), '')
  from (
    select extensions.urlencode(k::varchar) || '='
           || extensions.urlencode((case jsonb_typeof(v) when 'string' then v #>> '{}' else v::text end)::varchar) as part
      from jsonb_each(p) as e(k, v)
     where jsonb_typeof(v) not in ('array', 'null')
    union all
    select extensions.urlencode((k || '[]')::varchar) || '=' || extensions.urlencode((x #>> '{}')::varchar)
      from jsonb_each(p) as e(k, v)
      cross join lateral jsonb_array_elements(v) as x
     where jsonb_typeof(v) = 'array'
  ) s;
$$;

create or replace function private.solustop_request(
  p_account uuid,
  p_method  text,
  p_path    text,
  p_params  jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client text;
  v_key    text;
  v_auth   text;
  v_resp   extensions.http_response;
begin
  select sa.api_client, ds.decrypted_secret
    into v_client, v_key
    from public.solustop_accounts sa
    join vault.decrypted_secrets ds on ds.id = sa.vault_secret_id
   where sa.id = p_account;
  if v_client is null then
    raise exception 'Compte Solustop introuvable';
  end if;

  v_auth := private.solustop_query(jsonb_build_object('api_client', v_client, 'api_key', v_key));
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '20000');

  if p_method = 'GET' then
    v_resp := extensions.http((
      'GET',
      'https://api.solustop.com/' || p_path || '?' || v_auth || '&' || private.solustop_query(p_params),
      array[]::extensions.http_header[], null, null
    )::extensions.http_request);
  else
    v_resp := extensions.http((
      'POST',
      'https://api.solustop.com/' || p_path || '?' || v_auth,
      array[]::extensions.http_header[],
      'application/x-www-form-urlencoded',
      private.solustop_query(p_params)
    )::extensions.http_request);
  end if;

  -- Le message d'erreur ne contient jamais l'URL (elle porte la clé).
  if v_resp.status <> 200 then
    raise exception 'Solustop % : HTTP % %', p_path, v_resp.status, left(v_resp.content, 300);
  end if;
  return v_resp.content::jsonb;
end;
$$;

-- ---------------------------------------------------------------------------
-- Lecture des points d'un événement chez Soluweb (rien n'est stocké).
-- p_since : ne renvoie que les points à partir de cette heure (direct).
-- ---------------------------------------------------------------------------
create or replace function private.fetch_event_points(p_event_id uuid, p_since timestamptz)
returns table (
  event_beacon_id uuid,
  display_name    text,
  ts              timestamptz,
  lat             double precision,
  lon             double precision,
  speed_kmh       double precision,
  course          double precision,
  precision_m     double precision
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_event   public.events;
  v_from    timestamptz;
  v_to      timestamptz;
  v_account uuid;
  v_mobiles jsonb;
  v_resp    jsonb;
begin
  select * into v_event from public.events where id = p_event_id;
  if not found then
    raise exception 'Événement introuvable';
  end if;

  v_from := greatest(v_event.starts_at, coalesce(p_since, v_event.starts_at));
  v_to   := least(now(), public.event_effective_end(v_event));
  if v_to <= v_from then
    return;
  end if;

  for v_account, v_mobiles in
    select b.solustop_account_id, jsonb_agg(b.solustop_mobile_id)
      from public.event_beacons eb
      join public.beacons b on b.id = eb.beacon_id
     where eb.event_id = p_event_id
     group by b.solustop_account_id
  loop
    v_resp := private.solustop_request(v_account, 'GET', 'api/mobile/data', jsonb_build_object(
      'mobiles', v_mobiles,
      'from', (extract(epoch from v_from) * 1000)::bigint,
      'to',   (extract(epoch from v_to)   * 1000)::bigint,
      'info_mobile', 1,
      'data_position', 1
    ));
    if jsonb_typeof(v_resp) <> 'array' then
      raise exception 'Réponse Solustop inattendue : %', left(v_resp::text, 300);
    end if;

    return query
      select eb.id,
             eb.display_name,
             to_timestamp((p ->> 'dt')::bigint / 1000.0),
             (p ->> 'latitude')::double precision,
             (p ->> 'longitude')::double precision,
             (p ->> 'speed')::double precision,
             (p ->> 'course')::double precision,
             (p ->> 'precision')::double precision
        from jsonb_array_elements(v_resp) as item
        join public.beacons b
          on b.solustop_account_id = v_account
         and b.solustop_mobile_id = (item #>> '{info,mobile,mobile}')::bigint
        join public.event_beacons eb
          on eb.beacon_id = b.id and eb.event_id = p_event_id
        cross join lateral jsonb_array_elements(coalesce(item #> '{data,position}', '[]'::jsonb)) as p
       where p ->> 'latitude' is not null
         and p ->> 'longitude' is not null
         and to_timestamp((p ->> 'dt')::bigint / 1000.0) >= v_from
         and to_timestamp((p ->> 'dt')::bigint / 1000.0) <= v_to
       order by eb.id, 3;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Envoi d'un mode de suivi (preset Solustop) à des balises, maintenant ou à
-- une date donnée. Chaque envoi est tracé dans config_commands.
-- ---------------------------------------------------------------------------
create or replace function private.schedule_mode(
  p_event_id   uuid,
  p_beacon_ids uuid[],
  p_mode_code  text,
  p_at         timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid;
  v_systems jsonb;
  v_preset  bigint;
  v_params  jsonb;
  v_resp    jsonb;
  v_status  text;
  v_beacons uuid[];
begin
  for v_account, v_systems, v_beacons in
    select b.solustop_account_id, jsonb_agg(b.solustop_system_id), array_agg(b.id)
      from public.beacons b
     where b.id = any (p_beacon_ids)
     group by b.solustop_account_id
  loop
    select solustop_preset_id into v_preset
      from public.tracking_mode_presets
     where mode_code = p_mode_code and solustop_account_id = v_account;

    if v_preset is null then
      v_status := 'failed';
      v_resp := jsonb_build_object('error', 'Aucune configuration Solustop pour le mode ' || p_mode_code);
    else
      v_params := jsonb_build_object('systems', v_systems, 'preset', v_preset);
      -- Une date proche ou passée = application immédiate.
      if p_at > now() + interval '1 minute' then
        v_params := v_params || jsonb_build_object('at', (extract(epoch from p_at) * 1000)::bigint);
      end if;
      begin
        v_resp := private.solustop_request(v_account, 'POST', 'api/system/config/preset/apply', v_params);
        v_status := case when v_resp ->> 'state' = 'success' then 'scheduled' else 'failed' end;
      exception when others then
        v_status := 'failed';
        v_resp := jsonb_build_object('error', sqlerrm);
      end;
    end if;

    insert into public.config_commands (event_id, beacon_id, mode_code, apply_at, status, response)
    select p_event_id, bid, p_mode_code, greatest(p_at, now()), v_status, v_resp
      from unnest(v_beacons) as bid;
  end loop;
end;
$$;

-- Annule les envois encore prévus d'un événement à une date donnée.
create or replace function private.cancel_scheduled(p_event_id uuid, p_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c record;
begin
  for c in
    select cc.id, cc.mode_code, b.solustop_account_id, b.solustop_system_id, p.solustop_preset_id
      from public.config_commands cc
      join public.beacons b on b.id = cc.beacon_id
      left join public.tracking_mode_presets p
        on p.mode_code = cc.mode_code and p.solustop_account_id = b.solustop_account_id
     where cc.event_id = p_event_id
       and cc.apply_at = p_at
       and cc.status = 'scheduled'
       and cc.apply_at > now()
  loop
    begin
      perform private.solustop_request(c.solustop_account_id, 'POST', 'api/system/config/history/delete',
        jsonb_strip_nulls(jsonb_build_object(
          'system', c.solustop_system_id,
          'dtScheduledSending', (extract(epoch from p_at) * 1000)::bigint,
          'preset', c.solustop_preset_id)));
      update public.config_commands set status = 'cancelled' where id = c.id;
    exception when others then
      update public.config_commands
         set response = coalesce(response, '{}'::jsonb) || jsonb_build_object('cancel_error', sqlerrm)
       where id = c.id;
    end;
  end loop;
end;
$$;

revoke all on all functions in schema private from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Accès : l'événement appartient à l'utilisateur, ou il est admin.
-- ---------------------------------------------------------------------------
create or replace function private.assert_event_access(p_event_id uuid)
returns public.events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.events;
begin
  select * into v_event from public.events where id = p_event_id;
  if not found or not (v_event.owner_id = (select auth.uid()) or public.is_admin()) then
    raise exception 'Événement introuvable' using errcode = 'P0002';
  end if;
  return v_event;
end;
$$;
revoke all on function private.assert_event_access(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- RPC entraîneur / admin
-- ---------------------------------------------------------------------------

-- Crée et lance un entraînement. p_beacons : [{ "beacon_id": "...", "display_name": "Hugues" }, ...]
create or replace function public.create_event(
  p_name       text,
  p_starts_at  timestamptz,
  p_ends_at    timestamptz,
  p_mode_code  text,
  p_beacons    jsonb,
  p_owner_id   uuid default null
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
begin
  if (select auth.uid()) is null then
    raise exception 'Connexion requise';
  end if;
  v_owner := case when public.is_admin() then coalesce(p_owner_id, (select auth.uid())) else (select auth.uid()) end;

  if exists (select 1 from public.profiles where id = (select auth.uid()) and disabled_at is not null) then
    raise exception 'Compte désactivé';
  end if;
  if not exists (select 1 from public.tracking_modes where code = p_mode_code and not is_standby) then
    raise exception 'Mode de suivi inconnu';
  end if;
  if p_beacons is null or jsonb_typeof(p_beacons) <> 'array' or jsonb_array_length(p_beacons) = 0 then
    raise exception 'Choisis au moins une balise';
  end if;

  select array_agg((x ->> 'beacon_id')::uuid) into v_ids from jsonb_array_elements(p_beacons) x;
  select count(*) into v_count
    from public.beacons
   where id = any (v_ids) and owner_id = v_owner and removed_at is null;
  if v_count <> cardinality(v_ids) then
    raise exception 'Une des balises n''appartient pas à ce compte';
  end if;

  insert into public.events (owner_id, name, starts_at, ends_at, mode_code)
  values (v_owner, coalesce(nullif(trim(p_name), ''), 'Entraînement du ' || to_char(p_starts_at, 'DD/MM')),
          p_starts_at, p_ends_at, p_mode_code)
  returning id into v_event;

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

  -- Effets externes en dernier : le mode au début, la Veille à la fin.
  perform private.schedule_mode(v_event, v_ids, p_mode_code, p_starts_at);
  perform private.schedule_mode(v_event, v_ids,
    (select code from public.tracking_modes where is_standby limit 1), p_ends_at);

  return v_event;
end;
$$;

-- Arrête un entraînement maintenant : Veille immédiate, envois prévus annulés.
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

  if v_event.starts_at > now() then
    perform private.cancel_scheduled(p_event_id, v_event.starts_at);
  end if;
  perform private.cancel_scheduled(p_event_id, v_event.ends_at);
  perform private.schedule_mode(p_event_id, v_ids,
    (select code from public.tracking_modes where is_standby limit 1), now());
end;
$$;

-- Prolonge un entraînement (3 jours maximum au total).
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

  select array_agg(beacon_id) into v_ids from public.event_beacons where event_id = p_event_id;
  perform private.cancel_scheduled(p_event_id, v_event.ends_at);
  perform private.schedule_mode(p_event_id, v_ids,
    (select code from public.tracking_modes where is_standby limit 1), p_new_ends_at);
end;
$$;

-- Points d'un événement (entraîneur propriétaire ou admin).
create or replace function public.get_event_points(p_event_id uuid, p_since timestamptz default null)
returns table (
  event_beacon_id uuid,
  display_name    text,
  ts              timestamptz,
  lat             double precision,
  lon             double precision,
  speed_kmh       double precision,
  course          double precision,
  precision_m     double precision
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_event_access(p_event_id);
  return query select * from private.fetch_event_points(p_event_id, p_since);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC publiques (lien de partage, sans compte)
-- ---------------------------------------------------------------------------
create or replace function public.public_get_event(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', e.id,
    'name', e.name,
    'starts_at', e.starts_at,
    'ends_at', public.event_effective_end(e),
    'mode', e.mode_code,
    'beacons', coalesce((select jsonb_agg(jsonb_build_object('id', eb.id, 'display_name', eb.display_name)
                                          order by eb.display_name)
                           from public.event_beacons eb where eb.event_id = e.id), '[]'::jsonb),
    'tracks', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'display_name', t.display_name)
                                         order by t.display_name)
                          from public.imported_tracks t where t.event_id = e.id), '[]'::jsonb)
  )
  from public.events e
  where e.share_token = p_token;
$$;

create or replace function public.public_get_event_points(p_token text, p_since timestamptz default null)
returns table (
  event_beacon_id uuid,
  display_name    text,
  ts              timestamptz,
  lat             double precision,
  lon             double precision,
  speed_kmh       double precision,
  course          double precision,
  precision_m     double precision
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_id uuid;
begin
  select id into v_event_id from public.events where share_token = p_token;
  if v_event_id is null then
    raise exception 'Lien invalide' using errcode = 'P0002';
  end if;
  return query select * from private.fetch_event_points(v_event_id, p_since);
end;
$$;

create or replace function public.public_get_imported_points(p_token text)
returns table (track_id uuid, display_name text, ts timestamptz, lat double precision,
               lon double precision, speed double precision, heading double precision)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id, t.display_name, p.ts, p.lat, p.lon, p.speed, p.heading
    from public.events e
    join public.imported_tracks t on t.event_id = e.id
    join public.imported_points p on p.track_id = t.id
   where e.share_token = p_token
   order by t.id, p.ts;
$$;

-- ---------------------------------------------------------------------------
-- RPC admin
-- ---------------------------------------------------------------------------

-- Enregistre un compte Solustop ; la clé part dans Vault.
create or replace function public.admin_register_solustop_account(p_name text, p_api_client text, p_api_key text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret uuid;
  v_id     uuid;
begin
  if not public.is_admin() and (select auth.uid()) is not null then
    raise exception 'Réservé à l''admin';
  end if;
  v_secret := vault.create_secret(p_api_key, 'solustop_' || p_api_client, 'Clé API Solustop ' || p_name);
  insert into public.solustop_accounts (name, api_client, vault_secret_id)
  values (p_name, p_api_client, v_secret)
  returning id into v_id;
  return v_id;
end;
$$;

-- Balises visibles chez Solustop, avec leur présence dans notre parc.
create or replace function public.admin_list_solustop_beacons(p_account uuid)
returns table (serial text, solustop_mobile_id bigint, solustop_system_id bigint, beacon_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_mobiles jsonb;
  v_systems jsonb;
begin
  if not public.is_admin() then
    raise exception 'Réservé à l''admin';
  end if;
  v_mobiles := private.solustop_request(p_account, 'GET', 'api/mobile/list');
  v_systems := private.solustop_request(p_account, 'GET', 'api/system/list');
  return query
    select m ->> 'name',
           (m ->> 'mobile')::bigint,
           (s ->> 'system')::bigint,
           b.id
      from jsonb_array_elements(v_mobiles) m
      left join lateral (
        select s from jsonb_array_elements(v_systems) s where s ->> 'serial' = m ->> 'name' limit 1
      ) sys on true
      left join public.beacons b
        on b.solustop_account_id = p_account and b.solustop_mobile_id = (m ->> 'mobile')::bigint
     order by 1;
end;
$$;

-- Les fonctions admin et privées ne sont jamais exécutables sans compte.
revoke execute on function public.admin_register_solustop_account(text, text, text) from public, anon;
revoke execute on function public.admin_list_solustop_beacons(uuid) from public, anon;
revoke execute on function public.create_event(text, timestamptz, timestamptz, text, jsonb, uuid) from public, anon;
revoke execute on function public.stop_event(uuid) from public, anon;
revoke execute on function public.extend_event(uuid, timestamptz) from public, anon;
revoke execute on function public.get_event_points(uuid, timestamptz) from public, anon;
grant execute on function public.public_get_event(text) to anon, authenticated;
grant execute on function public.public_get_event_points(text, timestamptz) to anon, authenticated;
grant execute on function public.public_get_imported_points(text) to anon, authenticated;
