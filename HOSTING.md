# ZYGON GUILDS: hosting and how the five computers connect

## Run here
`start.cmd` (serves `public/` on http://127.0.0.1:8765). After changing code or assets: `python build.py`.

## Put it online
Vercel is connected to the GitHub repository and serves `public/`: pushing is deploying.

## Connect Supabase (needed for five different computers)
1. supabase.com -> New project.
2. SQL Editor -> paste `supabase.sql` -> Run.
3. Guild owner only: copy `supabase-owner.sql` (kept off GitHub), put your password in it, run it.
4. Project Settings -> API (or the "Connect" button): copy the **Project URL** and the **anon / publishable** key.
5. Put both in `config.js`, run `python build.py`, commit and push. Never use the service_role / secret key.

## Accounts
- A new member picks a gender (their character) and one of five homes. The guild has five seats.
- The owner sees members and their IP addresses in Settings, and can remove one.
- A short password or an easy guild code can be guessed. Eight wrong passwords lock a name for 10 minutes.
- World changes live in members' browsers, so a member joining while everyone else is offline sees the default world.

## How the guild works
- Login: name, password, guild code. The database stores a bcrypt hash and the IP address it saw.
- An IP address is a weak identity: homes and offices share one, mobile ones change.
- Browsers connect directly to each other (WebRTC). Supabase Realtime only introduces them.
  Chat, positions (up to 20 a second), changes, uploaded files, audio and video go browser to browser.
- Members can see each other's IP addresses. That comes with direct connections.
- Some mobile and office networks block direct connections. Those need a TURN relay in `config.js`.
- There is no central copy of the home: it lives in the members' browsers and syncs when they are
  online together. Clearing browser data on the only copy loses it.

## Uploads
GLB, self-contained GLTF, STL or OBJ, up to 40 MB. Converted to exponent form in the uploader's own
browser (no conversion server needed), then sent to the guild.

## Licences
The jet is FlightGear's Citation X (GPL): hosting it means keeping its licence with it and offering the
source (github.com/FGMEMBERS/CitationX plus `convert_vehicles.py`). The robot is Unitree G1 (BSD-3).
Poly Haven assets are CC0.

## Not yet tested
Real Supabase and Vercel, two different computers or networks, a real camera and microphone.
Without `config.js` filled in, only tabs of one browser connect.
