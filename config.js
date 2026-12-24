// Fill in from Supabase: Project Settings -> API. Use the public "anon" key, never the service key.
// Left empty, the game runs in test mode: login stays in this browser and only tabs of one browser connect.
export default {
  guest: true,   // true: no sign-in, everyone plays alone. Set false once supabase.sql has been run in Supabase.
  url: 'https://jtneuciwhrvnepwpmhoj.supabase.co',
  key: 'sb_publishable_ZAJXFAcWtKMzOisElZunHA_Bab00moc',
  ice: [{urls: 'stun:stun.l.google.com:19302'}],   // add a TURN server here for strict networks
};
