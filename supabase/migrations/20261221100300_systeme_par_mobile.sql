-- Le compte Solustop n'a pas accès à api/system/list (HTTP 403 « Access denied »).
-- L'identifiant « système » de chaque balise (nécessaire pour lui envoyer une
-- configuration) est lu via api/system/config/get?mobile=…, qui est autorisé.

create or replace function private.solustop_system_of_mobile(p_account uuid, p_mobile bigint)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_resp jsonb;
begin
  v_resp := private.solustop_request(p_account, 'GET', 'api/system/config/get',
    jsonb_build_object('mobile', p_mobile));
  if jsonb_typeof(v_resp) = 'array' then
    return (v_resp -> 0 ->> 'system')::bigint;
  end if;
  return (v_resp ->> 'system')::bigint;
exception when others then
  return null;
end;
$$;
revoke all on function private.solustop_system_of_mobile(uuid, bigint) from public, anon, authenticated;

create or replace function public.admin_list_solustop_beacons(p_account uuid)
returns table (serial text, solustop_mobile_id bigint, solustop_system_id bigint, beacon_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_mobiles jsonb;
begin
  if not public.is_admin() then
    raise exception 'Réservé à l''admin';
  end if;
  v_mobiles := private.solustop_request(p_account, 'GET', 'api/mobile/list');
  return query
    select m ->> 'name',
           (m ->> 'mobile')::bigint,
           coalesce(b.solustop_system_id, private.solustop_system_of_mobile(p_account, (m ->> 'mobile')::bigint)),
           b.id
      from jsonb_array_elements(v_mobiles) m
      left join public.beacons b
        on b.solustop_account_id = p_account and b.solustop_mobile_id = (m ->> 'mobile')::bigint
     order by 1;
end;
$$;
revoke execute on function public.admin_list_solustop_beacons(uuid) from public, anon;
