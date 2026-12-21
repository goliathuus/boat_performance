-- Cache du direct : une lecture Solustop toutes les ~20 s par entraînement,
-- quel que soit le nombre de spectateurs.
--
-- Mémoire de passage, pas un stockage : table UNLOGGED (hors journal et hors
-- sauvegardes, vidée si la base redémarre), une ligne par entraînement en
-- direct, seulement les 15 dernières minutes de points, effacée dès la fin.
-- Le premier chargement d'un spectateur et le replay lisent toujours Solustop
-- directement.

create unlogged table if not exists private.live_cache (
  event_id   uuid primary key references public.events (id) on delete cascade,
  fetched_at timestamptz not null,
  from_ts    timestamptz not null,
  points     jsonb not null
);
revoke all on private.live_cache from public, anon, authenticated;

create or replace function private.live_event_points(p_event_id uuid, p_since timestamptz)
returns table (
  event_beacon_id uuid, display_name text, ts timestamptz,
  lat double precision, lon double precision,
  speed_kmh double precision, course double precision, precision_m double precision
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_window constant interval := interval '15 minutes'; -- points gardés
  c_ttl    constant interval := interval '20 seconds'; -- âge max du cache
  v_event  public.events;
  v_cache  private.live_cache;
  v_from   timestamptz;
begin
  -- Ménage : entraînements finis ou caches abandonnés.
  delete from private.live_cache lc
   using public.events e
   where e.id = lc.event_id
     and (public.event_effective_end(e) < now() or lc.fetched_at < now() - interval '10 minutes');

  select * into v_event from public.events where id = p_event_id;
  if not found then
    raise exception 'Événement introuvable';
  end if;

  -- Hors direct, ou demande qui remonte plus loin que la fenêtre : lecture directe.
  if p_since is null
     or now() < v_event.starts_at
     or now() > public.event_effective_end(v_event)
     or p_since < now() - c_window + interval '1 minute' then
    return query select * from private.fetch_event_points(p_event_id, p_since);
    return;
  end if;

  -- Un seul spectateur à la fois relit Solustop ; les autres attendent sa réponse.
  perform pg_advisory_xact_lock(hashtextextended('live_cache:' || p_event_id::text, 0));

  select * into v_cache from private.live_cache where event_id = p_event_id;
  if not found or v_cache.fetched_at < now() - c_ttl then
    v_from := greatest(v_event.starts_at, now() - c_window);
    insert into private.live_cache (event_id, fetched_at, from_ts, points)
    select p_event_id, now(), v_from, coalesce(jsonb_agg(to_jsonb(f)), '[]'::jsonb)
      from private.fetch_event_points(p_event_id, v_from) f
    on conflict (event_id) do update
      set fetched_at = excluded.fetched_at, from_ts = excluded.from_ts, points = excluded.points
    returning * into v_cache;
  end if;

  return query
    select x.event_beacon_id, x.display_name, x.ts, x.lat, x.lon, x.speed_kmh, x.course, x.precision_m
      from jsonb_to_recordset(v_cache.points) as x(
             event_beacon_id uuid, display_name text, ts timestamptz,
             lat double precision, lon double precision,
             speed_kmh double precision, course double precision, precision_m double precision)
     where x.ts >= p_since
     order by x.event_beacon_id, x.ts;
end;
$$;
revoke all on function private.live_event_points(uuid, timestamptz) from public, anon, authenticated;

create or replace function public.public_get_event_points(p_token text, p_since timestamptz default null)
returns table (
  event_beacon_id uuid, display_name text, ts timestamptz,
  lat double precision, lon double precision,
  speed_kmh double precision, course double precision, precision_m double precision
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
  return query select * from private.live_event_points(v_event_id, p_since);
end;
$$;

create or replace function public.get_event_points(p_event_id uuid, p_since timestamptz default null)
returns table (
  event_beacon_id uuid, display_name text, ts timestamptz,
  lat double precision, lon double precision,
  speed_kmh double precision, course double precision, precision_m double precision
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_event_access(p_event_id);
  return query select * from private.live_event_points(p_event_id, p_since);
end;
$$;
