-- Points critiques du bilan du 21/12/2026.
-- 1. Medium et Low ont enfin une config Solustop (presets créés par l'API :
--    1725 « Medium 30s », 1726 « Low 5min », copies de Mvt 1sec).
-- 2. Un mode sans config sur le compte Solustop d'une balise est refusé avant
--    tout envoi (avant : l'entraînement se créait et la balise gardait son réglage).
-- 3. Le statut des envois suit la réalité : « applied » quand l'historique
--    Solustop dit que la balise a reçu la config.

insert into public.tracking_mode_presets (mode_code, solustop_account_id, solustop_preset_id)
values ('entrainement', '69480e39-948d-42f3-8de3-819fb893ff6c', 1725),
       ('low',          '69480e39-948d-42f3-8de3-819fb893ff6c', 1726)
on conflict do nothing;

alter table public.config_commands drop constraint if exists config_commands_status_check;
alter table public.config_commands add constraint config_commands_status_check
  check (status = any (array['pending', 'scheduled', 'applied', 'failed', 'cancelled']));
alter table public.config_commands add column if not exists applied_at timestamptz;

create index if not exists config_commands_beacon_idx on public.config_commands (beacon_id);
create index if not exists config_commands_open_idx on public.config_commands (apply_at) where status = 'scheduled';

-- Refuse un mode qui n'a pas de config sur le compte Solustop d'une balise.
create or replace function private.assert_presets(p_beacon_ids uuid[], p_modes text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_missing text;
begin
  select m.label into v_missing
    from unnest(p_modes) as u(code)
    join public.tracking_modes m on m.code = u.code
    cross join (select distinct solustop_account_id from public.beacons where id = any (p_beacon_ids)) a
   where not exists (
     select 1 from public.tracking_mode_presets p
      where p.mode_code = u.code and p.solustop_account_id = a.solustop_account_id)
   limit 1;
  if v_missing is not null then
    raise exception 'Le mode % n''a pas encore de configuration Solustop : choisis un autre mode', v_missing;
  end if;
end;
$$;

-- Vérification juste avant les envois, dans create_event et add_event_beacons :
-- un trigger sur event_beacons voit les créneaux déjà enregistrés.
create or replace function private.event_beacons_presets_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.assert_presets(
    array[new.beacon_id],
    array(select distinct mode_code from public.event_segments where event_id = new.event_id)
      || array(select code from public.tracking_modes where is_standby));
  return new;
end;
$$;

drop trigger if exists event_beacons_presets_check on public.event_beacons;
create trigger event_beacons_presets_check
  before insert on public.event_beacons
  for each row execute function private.event_beacons_presets_check();

-- Relit l'historique Solustop des balises dont un envoi est passé mais pas
-- encore confirmé, et marque « applied » ceux que la balise a reçus.
create or replace function private.refresh_commands(p_beacon_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  b      record;
  v_hist jsonb;
begin
  for b in
    select bc.id, bc.solustop_account_id, bc.solustop_system_id, min(c.apply_at) as since
      from public.config_commands c
      join public.beacons bc on bc.id = c.beacon_id
     where c.status = 'scheduled'
       and c.apply_at <= now()
       and c.beacon_id = any (p_beacon_ids)
       and bc.solustop_system_id is not null
     group by bc.id
  loop
    begin
      v_hist := private.solustop_request(b.solustop_account_id, 'GET', 'api/system/config/history/list',
        jsonb_build_object(
          'system', b.solustop_system_id,
          'from', (extract(epoch from b.since - interval '1 hour') * 1000)::bigint,
          'to',   (extract(epoch from now() + interval '1 day') * 1000)::bigint));
    exception when others then
      continue; -- Solustop indisponible : on réessaiera à la prochaine lecture.
    end;
    if jsonb_typeof(v_hist) <> 'array' then
      continue;
    end if;

    -- Une entrée envoyée (sent=1) demandée à ±3 min de l'heure prévue = reçue.
    update public.config_commands c
       set status = 'applied',
           applied_at = to_timestamp((h ->> 'requestDatetime')::bigint / 1000.0)
      from jsonb_array_elements(v_hist) h
     where c.beacon_id = b.id
       and c.status = 'scheduled'
       and c.apply_at <= now()
       and (h ->> 'sent')::int = 1
       and abs(extract(epoch from to_timestamp((h ->> 'requestDatetime')::bigint / 1000.0) - c.apply_at)) <= 180;
  end loop;
end;
$$;

-- Appel depuis le front (fiche entraînement, flotte) : seulement ce qu'on voit.
create or replace function public.refresh_config_commands(p_event_id uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Connexion requise';
  end if;
  perform private.refresh_commands(array(
    select distinct c.beacon_id
      from public.config_commands c
      join public.events e on e.id = c.event_id
     where c.status = 'scheduled'
       and c.apply_at <= now()
       and (p_event_id is null or c.event_id = p_event_id)
       and (e.owner_id = (select auth.uid()) or public.is_admin())));
end;
$$;

revoke all on function public.refresh_config_commands(uuid) from public, anon;
grant execute on function public.refresh_config_commands(uuid) to authenticated;
revoke all on function private.refresh_commands(uuid[]) from public, anon, authenticated;
revoke all on function private.assert_presets(uuid[], text[]) from public, anon, authenticated;
revoke all on function private.event_beacons_presets_check() from public, anon, authenticated;
