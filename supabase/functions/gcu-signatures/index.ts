// GCU Esports trading card signatures: the small API behind the student page and the staff page.
// Data lives in the gcu_signatures schema, which nothing else can reach.
import postgres from "npm:postgres@3.4.5";

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 2, idle_timeout: 20 });

const TEAMS = ["VALORANT", "Team Lavender", "Overwatch", "League of Legends", "Marvel Rivals", "Rocket League", "Staff"];
const MAX_TOTAL = 1000; // hard ceiling on stored signatures
const MAX_PER_10_MIN = 80; // slows down anyone spamming the form

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-staff-key",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function clean(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

async function sha256(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function newKey(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function getSetting(key: string): Promise<string | null> {
  const rows = await sql`select value from gcu_signatures.settings where key = ${key}`;
  return rows.length ? rows[0].value : null;
}

async function isStaff(req: Request): Promise<boolean> {
  const key = req.headers.get("x-staff-key") || "";
  if (key.length < 20 || key.length > 100) return false;
  const want = await getSetting("staff_key_hash");
  if (!want) return false;
  const got = await sha256(key);
  let diff = got.length ^ want.length;
  for (let i = 0; i < got.length && i < want.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

function decodePng(b64: unknown): { bytes: Uint8Array; width: number; height: number } | null {
  if (typeof b64 !== "string" || b64.length < 100 || b64.length > 3_400_000) return null;
  let bin: string;
  try { bin = atob(b64); } catch { return null; }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const magic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 60 || magic.some((m, i) => bytes[i] !== m)) return null;
  const dv = new DataView(bytes.buffer);
  const width = dv.getUint32(16), height = dv.getUint32(20);
  const depth = bytes[24], colorType = bytes[25];
  // 8-bit RGBA only: that is what the page makes, and it guarantees a transparent background is possible.
  if (depth !== 8 || colorType !== 6) return null;
  if (width < 1 || height < 1 || width > 4000 || height > 4000) return null;
  return { bytes, width, height };
}

// "<Team> <Gamertag>", minus characters that file systems and SharePoint links refuse.
function fileStem(team: string, tag: string): string {
  return (team + " " + tag).replace(/[\\/:*?"<>|'\u0000-\u001f]/g, "").replace(/\s+/g, " ").replace(/[. ]+$/, "").trim() || "Signature";
}

function xml(v: string): string {
  return v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

const PUBLIC_BASE = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "") + "/functions/v1/gcu-signatures";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const path = new URL(req.url).pathname.replace(/^.*\/gcu-signatures/, "").replace(/\/+$/, "") || "/";

  try {
    // Is the page open? (It opens once staff access has been set up.)
    if (req.method === "GET" && path === "/status") {
      return json({ open: !!(await getSetting("staff_key_hash")) });
    }

    // A student submits a signature.
    if (req.method === "POST" && path === "/submit") {
      if (!(await getSetting("staff_key_hash"))) return json({ error: "This page isn't open yet." }, 403);
      const body = await req.json().catch(() => null);
      if (!body) return json({ error: "Something went wrong. Reload the page and try again." }, 400);
      const first = clean(body.first_name, 40), last = clean(body.last_name, 40), tag = clean(body.gamertag, 32);
      const team = typeof body.team === "string" ? body.team : "";
      if (!first || !last || !tag) return json({ error: "First name, last name and gamertag are all needed." }, 400);
      if (!TEAMS.includes(team)) return json({ error: "Choose your team from the list." }, 400);
      if (body.agreed !== true) return json({ error: "Tick the box to agree before you submit." }, 400);
      const png = decodePng(body.png_base64);
      if (!png) return json({ error: "The signature didn't come through. Clear it, sign again and resubmit." }, 400);
      const [c] = await sql`
        select count(*)::int as total,
               (count(*) filter (where created_at > now() - interval '10 minutes'))::int as recent
        from gcu_signatures.submissions`;
      if (c.total >= MAX_TOTAL) return json({ error: "This page is full. Let your coach know." }, 503);
      if (c.recent >= MAX_PER_10_MIN) return json({ error: "Lots of people are signing right now. Try again in a few minutes." }, 429);
      const [row] = await sql`
        insert into gcu_signatures.submissions (first_name, last_name, gamertag, team, png, png_width, png_height)
        values (${first}, ${last}, ${tag}, ${team}, ${png.bytes}, ${png.width}, ${png.height})
        returning id, created_at`;
      return json({ ok: true, id: row.id, created_at: row.created_at });
    }

    // Feed for the SharePoint hand-off: a private address that lists new signatures and serves each PNG.
    if (req.method === "GET" && path.startsWith("/feed/")) {
      const parts = path.split("/"); // ["", "feed", key, ("png", "<id>.png")]
      const want = await getSetting("feed_key");
      const got = parts[2] || "";
      if (!want || got.length < 20 || got !== want) return json({ error: "Not found." }, 404);
      if (parts.length === 3) {
        // Only the newest signature per team and gamertag, so a redo replaces the older file.
        const rows = await sql`
          select * from (
            select distinct on (team, lower(gamertag)) id, first_name, last_name, gamertag, team, created_at
            from gcu_signatures.submissions order by team, lower(gamertag), created_at desc
          ) s order by created_at desc limit 200`;
        const items = rows.map((r) =>
          "<item><title>" + xml(fileStem(r.team, r.gamertag)) + "</title>" +
          "<link>" + xml(PUBLIC_BASE + "/feed/" + want + "/png/" + r.id + ".png") + "</link>" +
          '<guid isPermaLink="false">' + r.id + "</guid>" +
          "<pubDate>" + new Date(r.created_at).toUTCString() + "</pubDate>" +
          "<description>" + xml(r.first_name + " " + r.last_name + ", " + r.gamertag + ", " + r.team) + "</description></item>"
        ).join("");
        const body = '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>' +
          "<title>GCU Esports trading card signatures</title><link>" + xml(PUBLIC_BASE) + "</link>" +
          "<description>New signatures, newest first</description>" + items + "</channel></rss>";
        return new Response(body, { headers: { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "no-store" } });
      }
      if (parts.length === 5 && parts[3] === "png") {
        const id = parts[4].replace(/\.png$/i, "");
        if (!UUID.test(id)) return json({ error: "Not found." }, 404);
        const rows = await sql`select png from gcu_signatures.submissions where id = ${id}`;
        if (!rows.length) return json({ error: "Not found." }, 404);
        return new Response(rows[0].png, { headers: { "Content-Type": "image/png", "Cache-Control": "no-store" } });
      }
      return json({ error: "Not found." }, 404);
    }

    // A feed for checking the SharePoint flow, with no student data. It is empty unless a test item
    // is switched on in settings. The flow points here until the private feed address is pasted into it.
    if (req.method === "GET" && (path === "/flowtest" || path === "/flowtest/png")) {
      if (path === "/flowtest/png") {
        const bin = atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==");
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new Response(bytes, { headers: { "Content-Type": "image/png", "Cache-Control": "no-store" } });
      }
      const at = await getSetting("flowtest_at");
      const title = (await getSetting("flowtest_title")) || "Flow Test";
      const item = at
        ? "<item><title>" + xml(title) + "</title><link>" + xml(PUBLIC_BASE + "/flowtest/png") + "</link>" +
          '<guid isPermaLink="false">flowtest-' + xml(at) + "</guid><pubDate>" + new Date(at).toUTCString() + "</pubDate>" +
          "<description>Test item</description></item>"
        : "";
      const body = '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel>' +
        "<title>GCU Esports signature flow test</title><link>" + xml(PUBLIC_BASE) + "</link>" +
        "<description>Test feed</description>" + item + "</channel></rss>";
      return new Response(body, { headers: { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "no-store" } });
    }

    // First-time setup: creates the private staff key. Works once.
    if (req.method === "POST" && path === "/staff/claim") {
      const key = newKey();
      // An empty value means staff access was cleared, so it can be set up again.
      const done = await sql`
        insert into gcu_signatures.settings (key, value) values ('staff_key_hash', ${await sha256(key)})
        on conflict (key) do update set value = excluded.value, updated_at = now()
          where gcu_signatures.settings.value = ''
        returning key`;
      if (!done.length) return json({ error: "Staff access is already set up." }, 409);
      return json({ key });
    }

    if (path.startsWith("/staff/")) {
      if (!(await isStaff(req))) return json({ error: "This staff link doesn't work." }, 401);

      if (req.method === "GET" && path === "/staff/list") {
        const rows = await sql`
          select id, first_name, last_name, gamertag, team, png_width, png_height, octet_length(png) as bytes, created_at
          from gcu_signatures.submissions order by created_at desc`;
        const roster = await sql`
          select id, team, first_name, last_name, gamertag, signed_elsewhere
          from gcu_signatures.roster order by team, sort, created_at`;
        return json({ entries: rows, roster });
      }

      // Staff add a signature from a photo (collected on paper or through Tessa's form).
      // The staff page has already turned the photo into the same PNG a student would submit.
      if (req.method === "POST" && path === "/staff/add") {
        const body = await req.json().catch(() => null);
        if (!body) return json({ error: "Something went wrong. Reload the page and try again." }, 400);
        const first = clean(body.first_name, 40), last = clean(body.last_name, 40), tag = clean(body.gamertag, 32);
        const team = typeof body.team === "string" ? body.team : "";
        if (!first || !last || !tag) return json({ error: "First name, last name and gamertag are all needed." }, 400);
        if (!TEAMS.includes(team)) return json({ error: "Choose a team." }, 400);
        const png = decodePng(body.png_base64);
        if (!png) return json({ error: "The cut-out didn't come through. Choose the photo again." }, 400);
        const [c] = await sql`select count(*)::int as total from gcu_signatures.submissions`;
        if (c.total >= MAX_TOTAL) return json({ error: "This page is full." }, 503);
        const [row] = await sql`
          insert into gcu_signatures.submissions (first_name, last_name, gamertag, team, png, png_width, png_height)
          values (${first}, ${last}, ${tag}, ${team}, ${png.bytes}, ${png.width}, ${png.height})
          returning id, created_at`;
        return json({ ok: true, id: row.id, created_at: row.created_at });
      }

      // The team lists behind "still to sign".
      if (req.method === "POST" && path === "/staff/roster/add") {
        const body = await req.json().catch(() => ({}));
        const first = clean(body.first_name, 40), last = clean(body.last_name, 40), tag = clean(body.gamertag, 32);
        const team = typeof body.team === "string" ? body.team : "";
        if (!TEAMS.includes(team)) return json({ error: "Choose a team." }, 400);
        if (!first && !tag) return json({ error: "Add a first name or a gamertag." }, 400);
        const [n] = await sql`select count(*)::int as n from gcu_signatures.roster`;
        if (n.n >= 500) return json({ error: "The list is full." }, 400);
        await sql`
          insert into gcu_signatures.roster (team, first_name, last_name, gamertag, sort)
          values (${team}, ${first}, ${last}, ${tag}, 1000)`;
        return json({ ok: true });
      }
      if (req.method === "POST" && path === "/staff/roster/remove") {
        const body = await req.json().catch(() => ({}));
        if (!UUID.test(body.id || "")) return json({ error: "Not found." }, 404);
        await sql`delete from gcu_signatures.roster where id = ${body.id}`;
        return json({ ok: true });
      }
      if (req.method === "POST" && path === "/staff/roster/mark") {
        const body = await req.json().catch(() => ({}));
        if (!UUID.test(body.id || "")) return json({ error: "Not found." }, 404);
        await sql`update gcu_signatures.roster set signed_elsewhere = ${body.signed_elsewhere === true} where id = ${body.id}`;
        return json({ ok: true });
      }

      if (req.method === "GET" && path.startsWith("/staff/png/")) {
        const id = path.slice("/staff/png/".length);
        if (!UUID.test(id)) return json({ error: "Not found." }, 404);
        const rows = await sql`select png from gcu_signatures.submissions where id = ${id}`;
        if (!rows.length) return json({ error: "Not found." }, 404);
        return new Response(rows[0].png, { headers: { ...cors, "Content-Type": "image/png", "Cache-Control": "no-store" } });
      }

      if (req.method === "POST" && path === "/staff/delete") {
        const body = await req.json().catch(() => ({}));
        if (!UUID.test(body.id || "")) return json({ error: "Not found." }, 404);
        await sql`delete from gcu_signatures.submissions where id = ${body.id}`;
        return json({ ok: true });
      }

      // The private feed address for the SharePoint flow. Made on first ask; reset replaces it.
      if (req.method === "POST" && path === "/staff/feed") {
        const body = await req.json().catch(() => ({}));
        if (body.reset === true) {
          await sql`insert into gcu_signatures.settings (key, value) values ('feed_key', ${newKey()})
                    on conflict (key) do update set value = excluded.value, updated_at = now()`;
        } else {
          await sql`insert into gcu_signatures.settings (key, value) values ('feed_key', ${newKey()}) on conflict (key) do nothing`;
        }
        return json({ url: PUBLIC_BASE + "/feed/" + (await getSetting("feed_key")) });
      }

      // Replaces the staff key. The old staff link stops working.
      if (req.method === "POST" && path === "/staff/reset") {
        const key = newKey();
        await sql`update gcu_signatures.settings set value = ${await sha256(key)}, updated_at = now() where key = 'staff_key_hash'`;
        return json({ ok: true, key });
      }
    }

    return json({ error: "Not found." }, 404);
  } catch (err) {
    console.error("gcu-signatures error:", err);
    return json({ error: "Something went wrong on our side. Try again in a minute." }, 500);
  }
});
