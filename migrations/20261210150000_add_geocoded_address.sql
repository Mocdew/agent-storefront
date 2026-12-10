-- add geocoded address
--
-- The customer search (PLAN.md section 15) finds businesses near a point, so
-- every business needs lat/lng, and until now only the demo seed set them.
-- /api/owner/revalidate geocodes the owner's address when they save it, and
-- records here which address the coordinates belong to, so later saves that
-- don't change the address cost nothing. Owners can't write this column:
-- only server code (amplify_admin) does.

alter table public.businesses
  add column geocoded_address text check (char_length(geocoded_address) <= 600);
