-- L'API REST de Supabase coupe les réponses à 1 000 lignes : une ligne par point
-- tronquait les traces (une journée à 1 point/s ≈ 6 000 points par bateau).
-- Ces fonctions renvoient une ligne par bateau, avec ses points dans un tableau
-- compact [t_ms, lat, lon, vitesse_kmh, cap].

create or replace function public.public_get_event_tracks(p_token text, p_since timestamptz default null)
returns table (event_beacon_id uuid, points jsonb)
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
  return query
    select f.event_beacon_id,
           jsonb_agg(jsonb_build_array(
             (extract(epoch from f.ts) * 1000)::bigint, f.lat, f.lon, f.speed_kmh, f.course
           ) order by f.ts)
      from private.fetch_event_points(v_event_id, p_since) f
     group by f.event_beacon_id;
end;
$$;

create or replace function public.public_get_imported_tracks(p_token text)
returns table (track_id uuid, points jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id,
         jsonb_agg(jsonb_build_array((extract(epoch from p.ts) * 1000)::bigint, p.lat, p.lon, p.speed, p.heading) order by p.ts)
    from public.events e
    join public.imported_tracks t on t.event_id = e.id
    join public.imported_points p on p.track_id = t.id
   where e.share_token = p_token
   group by t.id;
$$;

grant execute on function public.public_get_event_tracks(text, timestamptz) to anon, authenticated;
grant execute on function public.public_get_imported_tracks(text) to anon, authenticated;
