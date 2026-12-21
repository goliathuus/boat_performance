-- Rythmes des modes revus (21/12/2026, demande utilisateur) :
--   Ultra High : 1 position / 1 s (ancien High, preset Mvt 1sec 1722), envoi 1 min.
--                Seulement dans « Personnaliser par créneaux » (planner_only),
--                pour qu'on ne la choisisse pas par défaut.
--   High       : 1 position / 5 s, envoi 1 min (preset High 5s 1727, nouveau).
--   Medium     : 1 position / 30 s, envoi 5 min (preset 1725 mis à jour).
--   Low        : 1 position / 1 min, envoi 5 min (preset 1726 mis à jour, renommé Low 1min).
-- Ultra High et High partagent la limite de 6 h par entraînement (groupe high).
-- Le code « course » reste celui du 1 s : les anciens entraînements gardent leur sens.

alter table public.tracking_modes add column if not exists planner_only boolean not null default false;

update public.tracking_modes
   set label = 'Ultra High', description = 'Départs, régate serrée : chaque seconde',
       planner_only = true, sort = 1
 where code = 'course';

insert into public.tracking_modes
  (code, label, description, gps_interval_s, movement_gps_on, is_default, is_standby, sort, budget_group, budget_hours)
values ('high', 'High', 'Régate, manœuvres', 5, true, false, false, 2, 'high', 6)
on conflict (code) do nothing;

update public.tracking_modes set sort = 3 where code = 'entrainement';
update public.tracking_modes set sort = 4, gps_interval_s = 60, description = 'Convoyage, attente : peu de points' where code = 'low';
update public.tracking_modes set sort = 5 where code = 'veille';

insert into public.tracking_mode_presets (mode_code, solustop_account_id, solustop_preset_id)
values ('high', '69480e39-948d-42f3-8de3-819fb893ff6c', 1727)
on conflict do nothing;
