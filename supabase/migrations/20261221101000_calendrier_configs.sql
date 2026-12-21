-- L'info « i » doit lire le calendrier : au repos, la balise se réveille aux pas
-- actifs du calendrier (576 pas de 2,5 min par jour), pas toutes les « interval ».
drop function public.get_mode_configs();
create function public.get_mode_configs()
returns table (mode_code text, preset_id bigint, preset_name text, gps jsonb, gsm jsonb, gps_cal jsonb, gsm_cal jsonb)
language plpgsql
security definer
set search_path = ''
as $$
declare
  a record;
  v_resp jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'Connexion requise';
  end if;
  for a in select distinct solustop_account_id from public.tracking_mode_presets loop
    v_resp := private.solustop_request(a.solustop_account_id, 'GET', 'api/system/config/preset/list', '{}'::jsonb);
    return query
      select tp.mode_code, tp.solustop_preset_id, p ->> 'name',
             p #> '{config,gps,masks}', p #> '{config,gsm,masks}',
             coalesce(p #> '{config,gps,calendar}', p #> '{config,gps,cal}'),
             coalesce(p #> '{config,gsm,calendar}', p #> '{config,gsm,cal}')
        from public.tracking_mode_presets tp
        join jsonb_array_elements(case when jsonb_typeof(v_resp) = 'array' then v_resp else '[]'::jsonb end) p
          on (p ->> 'preset')::bigint = tp.solustop_preset_id
       where tp.solustop_account_id = a.solustop_account_id;
  end loop;
end;
$$;
revoke execute on function public.get_mode_configs() from public, anon;
grant execute on function public.get_mode_configs() to authenticated;
