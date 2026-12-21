-- Modifier un entraînement après sa création : ajouter ou retirer des balises,
-- changer l'heure de fin (plus tôt ou plus tard), le supprimer.
-- Chaque fonction met la base à jour et vérifie les garde-fous d'abord, puis
-- envoie les ordres à Solustop en dernier.

-- Annule les envois encore à venir d'un entraînement : pour une balise (ou
-- toutes), à partir d'une date (ou de maintenant).
create or replace function private.cancel_commands(
  p_event_id  uuid,
  p_beacon_id uuid default null,
  p_from      timestamptz default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c record;
begin
  for c in
    select cc.id, cc.apply_at, b.solustop_account_id, b.solustop_system_id, p.solustop_preset_id
      from public.config_commands cc
      join public.beacons b on b.id = cc.beacon_id
      left join public.tracking_mode_presets p
        on p.mode_code = cc.mode_code and p.solustop_account_id = b.solustop_account_id
     where cc.event_id = p_event_id
       and (p_beacon_id is null or cc.beacon_id = p_beacon_id)
       and cc.status = 'scheduled'
       and cc.apply_at > greatest(now(), coalesce(p_from, now()) - interval '1 second')
  loop
    begin
      perform private.solustop_request(c.solustop_account_id, 'POST', 'api/system/config/history/delete',
        jsonb_strip_nulls(jsonb_build_object(
          'system', c.solustop_system_id,
          'dtScheduledSending', (extract(epoch from c.apply_at) * 1000)::bigint,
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
revoke all on function private.cancel_commands(uuid, uuid, timestamptz) from public, anon, authenticated;

-- Programme sur des balises le planning restant d'un entraînement : le mode du
-- créneau en cours tout de suite (ou au départ), les créneaux suivants, la Veille à la fin.
create or replace function private.schedule_remaining(p_event_id uuid, p_beacon_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.events;
  seg record;
begin
  select * into v_event from public.events where id = p_event_id;
  for seg in
    select s.mode_code,
           s.starts_at,
           coalesce(lead(s.starts_at) over (order by s.starts_at), v_event.ends_at) as ends_at
      from public.event_segments s
     where s.event_id = p_event_id
     order by s.starts_at
  loop
    if seg.ends_at > now() then
      perform private.schedule_mode(p_event_id, p_beacon_ids, seg.mode_code, greatest(seg.starts_at, now()));
    end if;
  end loop;
  perform private.schedule_mode(p_event_id, p_beacon_ids,
    (select code from public.tracking_modes where is_standby limit 1), v_event.ends_at);
end;
$$;
revoke all on function private.schedule_remaining(uuid, uuid[]) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Ajouter des balises : p_beacons = [{ "beacon_id": "...", "display_name": "..." }]
-- ---------------------------------------------------------------------------
create or replace function public.add_event_beacons(p_event_id uuid, p_beacons jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.events;
  v_ids   uuid[];
  v_count integer;
begin
  v_event := private.assert_event_access(p_event_id);
  if v_event.stopped_at is not null or v_event.ends_at <= now() then
    raise exception 'Cet entraînement est terminé';
  end if;
  if p_beacons is null or jsonb_typeof(p_beacons) <> 'array' or jsonb_array_length(p_beacons) = 0 then
    raise exception 'Choisis au moins une balise';
  end if;

  select array_agg((x ->> 'beacon_id')::uuid) into v_ids from jsonb_array_elements(p_beacons) x;
  select count(*) into v_count
    from public.beacons
   where id = any (v_ids) and owner_id = v_event.owner_id and removed_at is null;
  if v_count <> cardinality(v_ids) then
    raise exception 'Une des balises n''appartient pas à ce compte';
  end if;

  begin
    insert into public.event_beacons (event_id, beacon_id, display_name, period)
    select p_event_id,
           (x ->> 'beacon_id')::uuid,
           coalesce(nullif(trim(x ->> 'display_name'), ''), 'Balise ' || coalesce(b.short_number::text, b.serial)),
           tstzrange(v_event.starts_at, v_event.ends_at, '[)')
      from jsonb_array_elements(p_beacons) x
      join public.beacons b on b.id = (x ->> 'beacon_id')::uuid;
  exception
    when unique_violation then raise exception 'Une de ces balises est déjà dans l''entraînement';
    when exclusion_violation then raise exception 'Une des balises est déjà prise sur ces dates';
  end;

  perform private.schedule_remaining(p_event_id, v_ids);
end;
$$;

-- ---------------------------------------------------------------------------
-- Retirer une balise : ses envois prévus sont annulés ; si l'entraînement a
-- commencé, elle repasse en Veille tout de suite. Sa trace disparaît du replay.
-- ---------------------------------------------------------------------------
create or replace function public.remove_event_beacon(p_event_beacon_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_part  public.event_beacons;
  v_event public.events;
begin
  select * into v_part from public.event_beacons where id = p_event_beacon_id;
  if not found then
    raise exception 'Balise introuvable dans cet entraînement' using errcode = 'P0002';
  end if;
  v_event := private.assert_event_access(v_part.event_id);

  delete from public.event_beacons where id = p_event_beacon_id;

  if v_event.stopped_at is null and v_event.ends_at > now() then
    perform private.cancel_commands(v_event.id, v_part.beacon_id);
    if v_event.starts_at <= now() then
      perform private.schedule_mode(v_event.id, array[v_part.beacon_id],
        (select code from public.tracking_modes where is_standby limit 1), now());
    end if;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Changer l'heure de fin, plus tôt ou plus tard (3 jours maximum au total).
-- Plus tôt : les créneaux après la nouvelle fin disparaissent.
-- ---------------------------------------------------------------------------
create or replace function public.set_event_end(p_event_id uuid, p_new_ends_at timestamptz)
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
    raise exception 'Cet entraînement est terminé';
  end if;
  if p_new_ends_at <= now() + interval '1 minute' then
    raise exception 'La fin doit être dans le futur (sinon, arrête l''entraînement)';
  end if;
  if p_new_ends_at <= v_event.starts_at then
    raise exception 'La fin doit être après le départ';
  end if;
  if p_new_ends_at = v_event.ends_at then
    return;
  end if;

  begin
    update public.events set ends_at = p_new_ends_at where id = p_event_id;
  exception
    when check_violation then raise exception 'Un entraînement dure 3 jours au maximum';
    when exclusion_violation then raise exception 'Une des balises est déjà prise sur la nouvelle période';
  end;
  delete from public.event_segments where event_id = p_event_id and starts_at >= p_new_ends_at;
  perform private.assert_mode_budget(p_event_id);

  select array_agg(beacon_id) into v_ids from public.event_beacons where event_id = p_event_id;
  -- Ordres devenus faux : la Veille à l'ancienne fin, et tout ce qui tombe après la nouvelle.
  perform private.cancel_commands(p_event_id, null, least(v_event.ends_at, p_new_ends_at));
  if v_ids is not null then
    -- Plus tard : la Veille passe à la nouvelle fin. Plus tôt : idem, les créneaux
    -- restants avant la nouvelle fin sont déjà programmés.
    perform private.schedule_mode(p_event_id, v_ids,
      (select code from public.tracking_modes where is_standby limit 1), p_new_ends_at);
  end if;
end;
$$;

-- La prolongation passe par set_event_end.
create or replace function public.extend_event(p_event_id uuid, p_new_ends_at timestamptz)
returns void
language sql
security definer
set search_path = ''
as $$
  select public.set_event_end(p_event_id, p_new_ends_at);
$$;

-- ---------------------------------------------------------------------------
-- Supprimer un entraînement (créé par erreur) : envois prévus annulés, balises
-- en Veille s'il avait commencé. Le lien public et le replay disparaissent.
-- ---------------------------------------------------------------------------
create or replace function public.delete_event(p_event_id uuid)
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
  select array_agg(beacon_id) into v_ids from public.event_beacons where event_id = p_event_id;

  if v_event.stopped_at is null and v_event.ends_at > now() then
    perform private.cancel_commands(p_event_id);
    if v_event.starts_at <= now() and v_ids is not null then
      perform private.schedule_mode(p_event_id, v_ids,
        (select code from public.tracking_modes where is_standby limit 1), now());
    end if;
  end if;

  delete from public.events where id = p_event_id;
end;
$$;

revoke execute on function public.add_event_beacons(uuid, jsonb) from public, anon;
revoke execute on function public.remove_event_beacon(uuid) from public, anon;
revoke execute on function public.set_event_end(uuid, timestamptz) from public, anon;
revoke execute on function public.delete_event(uuid) from public, anon;
grant execute on function public.add_event_beacons(uuid, jsonb) to authenticated;
grant execute on function public.remove_event_beacon(uuid) to authenticated;
grant execute on function public.set_event_end(uuid, timestamptz) to authenticated;
grant execute on function public.delete_event(uuid) to authenticated;
