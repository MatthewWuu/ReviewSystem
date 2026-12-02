// Entry point: session handling, header and hash routing.
// Routes are plain hash names (no slashes) so they also work when the site is
// embedded in a viewer that only passes simple fragments:
//   #home              my reviews
//   #review-<id>       one review
//   #write-<id>        one report to write
//   #admin-<tab>       admin console (admins only)
import * as api from './api.js';
import { h, toast, errText, ask } from './util.js';
import { loginView, setPasswordView } from './views/login.js';
import { homeView } from './views/home.js';
import { reviewView } from './views/review.js';
import { writeView } from './views/write.js';
import { adminView } from './views/admin.js';

const cfg = window.NUTRIREVIEW_CONFIG || {};
const root = document.getElementById('app');
const ctx = { user: null, profile: null, cleanup: null, recovering: false };

document.title = cfg.studyName || 'NutriReview';

function header() {
  const p = ctx.profile;
  return h('header', { class: 'topbar' },
    h('div', { class: 'brand-wrap' },
      h('a', { class: 'brand', href: '#home' }, cfg.studyName || 'NutriReview'),
      api.demo ? h('span', { class: 'demo-pill', title: 'Demo data lives only in this browser' }, 'Demo') : null,
      api.demo ? h('button', {
        class: 'link small', type: 'button',
        onclick: async () => {
          if (!(await ask('Reset the demo? All changes made in this browser are discarded and the example data comes back.', { okLabel: 'Reset demo', danger: true }))) return;
          await api.resetDemo();
          location.hash = '#home';
          location.reload();
        },
      }, 'Reset demo') : null),
    p ? h('nav', {},
      h('a', { href: '#home' }, 'My tasks'),
      p.role === 'admin' ? h('a', { href: '#admin-overview' }, 'Admin') : null,
      h('span', { class: 'who' }, p.display_name || p.email),
      h('button', { class: 'link', onclick: async () => { await api.signOut(); location.hash = '#home'; } }, 'Sign out'))
      : null);
}

async function route() {
  if (ctx.cleanup) { try { ctx.cleanup(); } catch { /* ignore */ } ctx.cleanup = null; }
  root.replaceChildren();

  if (!api.configured) {
    root.append(h('main', { class: 'narrow' }, h('h1', {}, 'Not configured'),
      h('p', {}, 'Copy web/config.example.js to web/config.js and fill in the Supabase URL and anon key. See README.md.')));
    return;
  }
  if (ctx.recovering) {
    root.append(header(), setPasswordView(() => { ctx.recovering = false; route(); }));
    return;
  }
  if (!ctx.user) {
    root.append(header(), loginView());
    return;
  }
  if (!ctx.profile) {
    root.append(header(), h('main', { class: 'narrow' }, h('h1', {}, 'No study profile'),
      h('p', {}, 'You are signed in, but this account has no profile in the study. Contact the study team.')));
    return;
  }
  if (!ctx.profile.active) {
    root.append(header(), h('main', { class: 'narrow' }, h('h1', {}, 'Account paused'),
      h('p', {}, 'Your account is currently inactive. Contact the study team if this is unexpected.')));
    return;
  }

  const hash = location.hash || '#home';
  const main = h('main', {});
  root.append(header(), main);
  try {
    let m;
    if ((m = hash.match(/^#review-([0-9a-f-]{36})$/))) {
      ctx.cleanup = await reviewView(main, ctx, m[1]);
    } else if ((m = hash.match(/^#write-([0-9a-f-]{36})$/))) {
      ctx.cleanup = await writeView(main, ctx, m[1]);
    } else if ((m = hash.match(/^#admin(?:-(\w+))?$/))) {
      if (ctx.profile.role !== 'admin') { location.hash = '#home'; return; }
      await adminView(main, ctx, m[1] || 'overview');
    } else {
      await homeView(main, ctx);
    }
  } catch (e) {
    console.error(e);
    main.replaceChildren(h('div', { class: 'error-box' }, `Something went wrong: ${errText(e)}`));
  }
}

async function loadSession(session) {
  ctx.user = session?.user || null;
  ctx.profile = null;
  if (ctx.user) {
    try { ctx.profile = await api.myProfile(ctx.user.id); } catch (e) { toast(errText(e), 'error'); }
  }
}

async function start() {
  if (!api.configured) { route(); return; }
  const { data } = await api.sb.auth.getSession();
  await loadSession(data.session);
  // supabase-js may deadlock if the callback awaits other client calls, so the
  // work is deferred with setTimeout.
  api.sb.auth.onAuthStateChange((event, session) => {
    if (event === 'PASSWORD_RECOVERY') ctx.recovering = true;
    if (!['SIGNED_IN', 'SIGNED_OUT', 'PASSWORD_RECOVERY'].includes(event)) return;
    // SIGNED_IN is re-emitted when the tab regains focus; re-rendering then
    // would throw away unsaved edits on the review page.
    if (event === 'SIGNED_IN' && ctx.profile && session?.user?.id === ctx.user?.id) return;
    setTimeout(async () => { await loadSession(session); route(); }, 0);
  });
  window.addEventListener('hashchange', route);
  route();
}

start();
