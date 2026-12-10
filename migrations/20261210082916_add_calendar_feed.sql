-- add calendar feed
--
-- Each business can have one calendar feed link (/calendar/<token>.ics) that
-- shows its bookings in Google or Apple Calendar. The token is signed by the
-- server for the business id and calendar_feed_version (lib/calendar-token.ts),
-- so the link works only while the feed is on and the version still matches.
-- A new link, or turning the feed off, adds one to the version, so an old
-- link never works again.
--
-- Only server code changes these columns (/api/owner/calendar, after checking
-- the caller owns the business): owners get no insert or update grant on
-- them, and read them through the table's existing select grant and policy.

alter table public.businesses
  add column calendar_feed_version integer not null default 0 check (calendar_feed_version >= 0),
  add column calendar_feed_on boolean not null default false;
