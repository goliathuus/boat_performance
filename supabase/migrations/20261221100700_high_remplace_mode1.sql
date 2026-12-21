-- High remplace Mode 1 : même config Solustop (« Mvt 1sec », 1 position/s en mouvement).
-- Les références à course_1s passent sur course (High), puis course_1s disparaît.

update public.tracking_mode_presets p
   set mode_code = 'course'
 where mode_code = 'course_1s'
   and not exists (select 1 from public.tracking_mode_presets q
                    where q.mode_code = 'course' and q.solustop_account_id = p.solustop_account_id);
delete from public.tracking_mode_presets where mode_code = 'course_1s';

update public.events          set mode_code = 'course' where mode_code = 'course_1s';
update public.event_segments  set mode_code = 'course' where mode_code = 'course_1s';
update public.config_commands set mode_code = 'course' where mode_code = 'course_1s';

delete from public.tracking_modes where code = 'course_1s';

update public.tracking_modes
   set description = 'Régate, départs, manœuvres', gps_interval_s = 1, movement_gps_on = true, sort = 1
 where code = 'course';
update public.tracking_modes set sort = 2 where code = 'entrainement';
update public.tracking_modes set sort = 3 where code = 'low';
update public.tracking_modes set sort = 4 where code = 'veille';
