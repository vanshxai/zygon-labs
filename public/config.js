// Fill in from Supabase: Project Settings -> API. Use the public "anon" key, never the service key.
// Left empty, the game runs in test mode: login stays in this browser and only tabs of one browser connect.
export default {
  url: '',
  key: '',
  ice: [{urls: 'stun:stun.l.google.com:19302'}],   // add a TURN server here for strict networks
};
