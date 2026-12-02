// Demo-mode client: the in-memory fake, seeded with example data and saved to
// this browser's localStorage so a refresh keeps the demo's state.
import { FakeSupabase } from './fake_supabase.js';
import { seedDemo, DEMO_ACCOUNTS } from './seed.js';

// Bump the version when the example data changes, so old saved states are dropped.
const KEY = 'nutrireview-demo-v2';

export function createDemoClient() {
  const client = new FakeSupabase();
  let restored = false;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) { client.restore(JSON.parse(raw)); restored = true; }
  } catch { /* storage blocked or corrupt: start fresh */ }
  if (!restored) seedDemo(client);
  client.onWrite = () => {
    try { localStorage.setItem(KEY, JSON.stringify(client.snapshot())); } catch { /* demo still works, just not across reloads */ }
  };
  client.onWrite();
  return {
    client,
    accounts: DEMO_ACCOUNTS,
    reset() {
      client.onWrite = null;
      try { localStorage.removeItem(KEY); } catch { /* ignore */ }
    },
  };
}
