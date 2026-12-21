-- Les balises ajoutées avant la lecture de l'identifiant système (config/get) n'en
-- avaient pas : preset/apply répondait « No system given ! ». On complète, et
-- schedule_mode le relit lui-même s'il manque encore.

update public.beacons
   set solustop_system_id = private.solustop_system_of_mobile(solustop_account_id, solustop_mobile_id)
 where solustop_system_id is null;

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
  -- Identifiant système manquant (balise ajoutée sans lui) : on le relit chez Solustop.
  update public.beacons b
     set solustop_system_id = private.solustop_system_of_mobile(b.solustop_account_id, b.solustop_mobile_id)
   where b.id = any (p_beacon_ids) and b.solustop_system_id is null;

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
