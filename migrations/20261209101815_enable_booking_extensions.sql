-- enable booking extensions
--
-- btree_gist lets one GiST index compare a plain column (business_id) with "="
-- and a time range with "&&". The bookings table uses that for an exclusion
-- constraint, so the database itself refuses two live bookings that overlap.
-- pg_trgm is for fuzzy service search (find_businesses, week 2).
create extension if not exists "btree_gist" with schema extensions cascade;
create extension if not exists "pg_trgm" with schema extensions cascade;
