# GCU Esports trading card signatures

A small page where club team students sign for their trading cards, and a staff page
where Jackson and Raul download every signature as a transparent PNG plus a list.

- `public/` is the whole site (plain HTML, CSS and JavaScript, no build step). Render serves it as a static site.
  - `index.html` is the student page.
  - `staff/index.html` is the staff page. It opens with a private staff link.
- `supabase/functions/gcu-signatures/index.ts` is the API. It runs as an edge function in the
  Tally Supabase project and keeps everything in its own `gcu_signatures` schema.
- `supabase/schema.sql` is the database setup that was run once.

To take it all down after the cards are printed: delete the Render site, delete the
`gcu-signatures` edge function, and run `drop schema gcu_signatures cascade;`.
