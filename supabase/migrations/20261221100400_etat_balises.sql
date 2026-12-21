-- État en direct des balises visibles (batterie, dernier contact, dernière position),
-- lu chez Solustop à la demande. Rien n'est stocké.
-- Entraîneur : ses balises. Admin : tout le parc.

create or replace function public.get_beacons_status()
returns table (
  beacon_id      uuid,
  battery        integer,
  battery_at     timestamptz,
  last_contact   timestamptz,
  last_fix_at    timestamptz,
  lat            double precision,
  lon            double precision
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_admin   boolean := public.is_admin();
  v_account uuid;
  v_mobiles jsonb;
  v_resp    jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'Connexion requise';
  end if;

  for v_account, v_mobiles in
    select b.solustop_account_id, jsonb_agg(b.solustop_mobile_id)
      from public.beacons b
     where b.removed_at is null
       and (v_admin or b.owner_id = (select auth.uid()))
     group by b.solustop_account_id
  loop
    v_resp := private.solustop_request(v_account, 'GET', 'api/mobile/data', jsonb_build_object(
      'mobiles', v_mobiles,
      'info_mobile', 1,
      'data_battery', 1,
      'data_dtlast', 1,
      'data_position', 1,
      'light', 1
    ));
    if jsonb_typeof(v_resp) <> 'array' then
      continue;
    end if;

    return query
      select b.id,
             (item #>> '{data,battery,0,value}')::integer,
             to_timestamp((item #>> '{data,battery,0,dt}')::bigint / 1000.0),
             to_timestamp((item #>> '{data,dtlast}')::bigint / 1000.0),
             to_timestamp((item #>> '{data,position,0,dt}')::bigint / 1000.0),
             (item #>> '{data,position,0,latitude}')::double precision,
             (item #>> '{data,position,0,longitude}')::double precision
        from jsonb_array_elements(v_resp) item
        join public.beacons b
          on b.solustop_account_id = v_account
         and b.solustop_mobile_id = (item #>> '{info,mobile,mobile}')::bigint
         and b.removed_at is null;
  end loop;
end;
$$;

revoke execute on function public.get_beacons_status() from public, anon;
grant execute on function public.get_beacons_status() to authenticated;
