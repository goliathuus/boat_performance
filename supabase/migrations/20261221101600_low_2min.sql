-- Low : 1 position toutes les 2 min (preset Solustop 1726 renommé « Low 2min »,
-- envoi toujours toutes les 5 min).
update public.tracking_modes set gps_interval_s = 120 where code = 'low';
