-- Demo businesses for /demo and for trying a booking without signing up.
--
-- Three made-up businesses in Austin, TX, each named "(Demo)", with
-- descriptions that say bookings there are practice. They belong to the demo
-- owner, demo-owner@example.com, an account nobody signs in to. Running this
-- again updates the businesses and adds nothing twice.
--
-- 1. Create the demo owner once per environment, with a password nobody sees:
--      printf %s "$(openssl rand -base64 24)" | aws amplifygen3 local backend user create \
--        --email demo-owner@example.com --name "Demo owner" --email-verified
--    (deployed: aws amplifygen3 backend user create --env <env> ... with the same flags)
-- 2. Run this file:
--      aws amplifygen3 local db query --file scripts/demo-seed.sql
--      aws amplifygen3 db query --env <env> --file scripts/demo-seed.sql
--
-- Production gets it only with the owner's go-ahead.

-- The owner must have a verified email. Sign-up doesn't verify addresses, so
-- anyone could register demo-owner@example.com first; only `backend user
-- create --email-verified` (or a link sent to an inbox nobody has, at
-- example.com) makes it verified.
do $$
begin
  if not exists (select 1 from auth."user" where email = 'demo-owner@example.com' and "emailVerified") then
    raise exception 'Create the demo owner (demo-owner@example.com, email verified) first: see the top of scripts/demo-seed.sql. If an unverified account with that email exists, someone else made it: delete it first.';
  end if;
end;
$$;

with owner as (
  select id from auth."user" where email = 'demo-owner@example.com' and "emailVerified"
),
demo(slug, name, category, description, address, postal_code, lat, lng, booking_mode, buffer_min, slot_step_min) as (
  values
    ('demo-marias-barbershop', 'Maria''s Barbershop (Demo)', 'barbershop',
     'Demo business: bookings here are practice, not real appointments, and are removed within a day. Fades, classic cuts and beard work on East Cesar Chavez, with walk-ins welcome when the chair is free.',
     '1100 E Cesar Chavez St', '78702', 30.2596, -97.7331, 'auto', 5, 15),
    ('demo-lotus-nail-studio', 'Lotus Nail Studio (Demo)', 'nail-salon',
     'Demo business: bookings here are practice, not real appointments, and are removed within a day. Gel and classic manicures, pedicures and nail art on South Congress.',
     '1500 S Congress Ave', '78704', 30.2492, -97.7497, 'auto', 10, 15),
    ('demo-eastside-massage', 'Eastside Massage (Demo)', 'massage',
     'Demo business: bookings here are practice, not real appointments, and are removed within a day. Swedish, deep tissue and sports massage. New bookings wait for the therapist to confirm them.',
     '2000 E 6th St', '78702', 30.2628, -97.7228, 'approve', 15, 30)
)
insert into public.businesses
  (owner_id, slug, name, category, description, phone, email, website, address, city, region, postal_code, country,
   lat, lng, timezone, booking_mode, lead_time_min, horizon_days, buffer_min, slot_step_min, published, is_demo)
select owner.id, demo.slug, demo.name, demo.category, demo.description, null, null, null, demo.address,
       'Austin', 'TX', demo.postal_code, 'US', demo.lat, demo.lng, 'America/Chicago', demo.booking_mode,
       30, 30, demo.buffer_min, demo.slot_step_min, true, true
  from demo cross join owner
on conflict (slug) do update
   set name = excluded.name, category = excluded.category, description = excluded.description,
       address = excluded.address, postal_code = excluded.postal_code, lat = excluded.lat, lng = excluded.lng,
       booking_mode = excluded.booking_mode, buffer_min = excluded.buffer_min,
       slot_step_min = excluded.slot_step_min, published = true, is_demo = true
 where public.businesses.owner_id = excluded.owner_id;

-- Services, once: later runs leave them as they are, since bookings point at them.
with demo_service(slug, sort_order, name, description, duration_min, price_cents, tags) as (
  values
    ('demo-marias-barbershop', 0, 'Skin fade', 'Clipper fade down to the skin, scissor finish on top.', 45, 3500, array['fade', 'haircut', 'mens']),
    ('demo-marias-barbershop', 1, 'Classic haircut', 'Scissor or clipper cut, wash and style.', 30, 2800, array['haircut', 'trim', 'mens']),
    ('demo-marias-barbershop', 2, 'Beard trim', 'Shape-up with a hot towel.', 20, 1500, array['beard', 'shave']),
    ('demo-marias-barbershop', 3, 'Kids'' cut', 'For under-12s.', 30, 2000, array['haircut', 'kids', 'children']),
    ('demo-lotus-nail-studio', 0, 'Gel manicure', 'Shape, cuticle care and gel colour that lasts two to three weeks.', 45, 4000, array['manicure', 'nails', 'gel']),
    ('demo-lotus-nail-studio', 1, 'Classic pedicure', 'Soak, scrub, shape and polish.', 50, 4500, array['pedicure', 'feet', 'nails']),
    ('demo-lotus-nail-studio', 2, 'Nail art (add-on)', 'Simple designs on up to ten nails.', 15, 1500, array['nail art', 'design']),
    ('demo-eastside-massage', 0, 'Swedish massage, 60 minutes', 'Relaxing full-body massage.', 60, 8500, array['massage', 'relaxation', 'swedish']),
    ('demo-eastside-massage', 1, 'Deep tissue massage, 60 minutes', 'Firm pressure for tight muscles.', 60, 9500, array['massage', 'deep tissue', 'sports']),
    ('demo-eastside-massage', 2, 'Swedish massage, 90 minutes', 'The longer session.', 90, 12000, array['massage', 'relaxation', 'swedish'])
)
insert into public.services (business_id, name, description, duration_min, price_cents, currency, tags, sort_order)
select b.id, ds.name, ds.description, ds.duration_min, ds.price_cents, 'USD', ds.tags, ds.sort_order
  from demo_service ds
  join public.businesses b on b.slug = ds.slug and b.is_demo
 where not exists (select 1 from public.services s where s.business_id = b.id);

-- Opening hours, once: Monday to Saturday 9 to 7 (the barbershop also Sunday 10 to 4).
with demo_hours(slug, weekday, opens, closes) as (
  select slug, weekday, time '09:00', time '19:00'
    from unnest(array['demo-marias-barbershop', 'demo-lotus-nail-studio', 'demo-eastside-massage']) as slug
   cross join generate_series(1, 6) as weekday
  union all
  select 'demo-marias-barbershop', 0, time '10:00', time '16:00'
)
insert into public.weekly_hours (business_id, weekday, opens, closes)
select b.id, dh.weekday, dh.opens, dh.closes
  from demo_hours dh
  join public.businesses b on b.slug = dh.slug and b.is_demo
 where not exists (select 1 from public.weekly_hours w where w.business_id = b.id);

-- Sample bookings for the next few days, and a tidy-up.
select private.refresh_demo();
