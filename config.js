// 🎩 Christmas Name Hat — connection settings.
// Supabase → Project Settings → API (or "API Keys"):
//   supabaseUrl: the Project URL, e.g. https://abcdxyz.supabase.co
//   supabaseKey: the publishable key (sb_publishable_…) or the legacy "anon public" key.
// These two values are meant to be public. The database only lets the page call
// the hat_* functions, which check PINs on the server. NEVER put the
// service_role / secret key here.
window.HAT_CONFIG = {
  supabaseUrl: "PASTE_PROJECT_URL_HERE",
  supabaseKey: "PASTE_PUBLISHABLE_KEY_HERE",
};
