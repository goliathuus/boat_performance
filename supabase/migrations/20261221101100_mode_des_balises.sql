-- La flotte affiche le mode de chaque balise : la config active lue chez Solustop
-- (config/get), rapprochée de nos modes par le nom du preset, et le prochain
-- changement programmé par l'app (config_commands).

drop function public.get_beacons_status();

create function public.get_beacons_status()
returns table (
  beacon_id      uuid,
  battery        integer,
  battery_at     timestamptz,
  last_contact   timestamptz,
  last_fix_at    timestamptz,
  lat            double precision,
  lon            double precision,
  config_name    text,        -- nom de la config active chez Solustop
  mode_code      text,        -- notre mode correspondant (null si config hors app)
  next_mode_code text,        -- prochain changement programmé par l'app
  next_mode_at   timestamptz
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
  v_configs jsonb;
  v_presets jsonb;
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

    -- Config active et presets : une erreur ici ne doit pas masquer la batterie.
    begin
      v_configs := private.solustop_request(v_account, 'GET', 'api/system/config/get',
        jsonb_build_object('mobiles', v_mobiles, 'current', 1));
      v_presets := private.solustop_request(v_account, 'GET', 'api/system/config/preset/list', '{}'::jsonb);
    exception when others then
      v_configs := '[]'::jsonb;
      v_presets := '[]'::jsonb;
    end;
    if jsonb_typeof(v_configs) <> 'array' then v_configs := '[]'::jsonb; end if;
    if jsonb_typeof(v_presets) <> 'array' then v_presets := '[]'::jsonb; end if;

    return query
      select b.id,
             (item #>> '{data,battery,0,value}')::integer,
             to_timestamp((item #>> '{data,battery,0,dt}')::bigint / 1000.0),
             to_timestamp((item #>> '{data,dtlast}')::bigint / 1000.0),
             to_timestamp((item #>> '{data,position,0,dt}')::bigint / 1000.0),
             (item #>> '{data,position,0,latitude}')::double precision,
             (item #>> '{data,position,0,longitude}')::double precision,
             cfg.name,
             (select tp.mode_code
                from public.tracking_mode_presets tp
                join jsonb_array_elements(v_presets) p on (p ->> 'preset')::bigint = tp.solustop_preset_id
               where tp.solustop_account_id = v_account and p ->> 'name' = cfg.name
               limit 1),
             nxt.mode_code,
             nxt.apply_at
        from jsonb_array_elements(v_resp) item
        join public.beacons b
          on b.solustop_account_id = v_account
         and b.solustop_mobile_id = (item #>> '{info,mobile,mobile}')::bigint
         and b.removed_at is null
        left join lateral (
          select c #>> '{config,current,name}' as name
            from jsonb_array_elements(v_configs) c
           where (c ->> 'system')::bigint = b.solustop_system_id
           limit 1
        ) cfg on true
        left join lateral (
          select cc.mode_code, cc.apply_at
            from public.config_commands cc
           where cc.beacon_id = b.id and cc.status = 'scheduled' and cc.apply_at > now()
           order by cc.apply_at
           limit 1
        ) nxt on true;
  end loop;
end;
$$;

revoke execute on function public.get_beacons_status() from public, anon;
grant execute on function public.get_beacons_status() to authenticated;
