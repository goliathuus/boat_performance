-- Medium : 24 h au maximum par entraînement (au lieu de 12 h).
update public.tracking_modes set budget_hours = 24 where code = 'entrainement';
