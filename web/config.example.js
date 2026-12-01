// Copy to config.js and fill in from Supabase: Project Settings -> API.
// The anon key is designed to be public (it ships to every browser); access is
// controlled by the row-level security in supabase/schema.sql. Never put the
// service_role key here.
window.NUTRIREVIEW_CONFIG = {
  supabaseUrl: 'https://YOUR-PROJECT.supabase.co',
  supabaseAnonKey: 'YOUR-ANON-KEY',
  studyName: 'NutriOrion Expert Review',
};
