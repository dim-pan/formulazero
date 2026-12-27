-- Laps driven with a phone as the controller (tilt steering, game on a computer screen).
alter table public.laps drop constraint if exists laps_device_check;
alter table public.laps add constraint laps_device_check check (device in ('keyboard', 'gamepad', 'touch', 'phone'));
