// Sign in, create account with an invite code, and password reset.
import * as api from '../api.js';
import { h, toast, errText } from '../util.js';

export function loginView() {
  let mode = 'signin';
  const main = h('main', { class: 'narrow' });
  const slot = h('div', {});
  if (api.demo) main.append(demoCard());
  main.append(slot);

  const draw = () => {
    const email = h('input', { type: 'email', required: true, autocomplete: 'email', placeholder: 'you@example.org' });
    const pw = h('input', {
      type: 'password', required: true, minlength: 8,
      autocomplete: mode === 'signup' ? 'new-password' : 'current-password',
    });
    const code = h('input', { type: 'text', required: true, autocomplete: 'off', placeholder: 'From your invitation' });
    const btn = h('button', { type: 'submit', class: 'primary' },
      mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Send reset link');

    const form = h('form', {
      class: 'card form',
      onsubmit: async (e) => {
        e.preventDefault();
        btn.disabled = true;
        try {
          if (mode === 'signin') await api.signIn(email.value, pw.value);
          else if (mode === 'signup') {
            if (pw.value.length < 8) throw new Error('Use a password of at least 8 characters.');
            const res = await api.signUp(email.value, pw.value, code.value);
            if (!res.session) toast('Account created. Check your email to confirm it, then sign in.', 'info', 8000);
          } else {
            await api.sendPasswordReset(email.value);
            toast('If that email has an account, a reset link is on its way.', 'info', 8000);
            mode = 'signin'; draw();
          }
        } catch (err) {
          toast(errText(err), 'error', 8000);
        } finally {
          btn.disabled = false;
        }
      },
    },
    h('h1', {}, mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create your account' : 'Reset password'),
    mode === 'signup' ? h('p', { class: 'muted' }, 'Use the email address and invite code from your invitation.') : null,
    h('label', {}, 'Email', email),
    mode !== 'reset' ? h('label', {}, mode === 'signup' ? 'Choose a password (8+ characters)' : 'Password', pw) : null,
    mode === 'signup' ? h('label', {}, 'Invite code', code) : null,
    btn,
    h('div', { class: 'form-links' },
      mode !== 'signin' ? h('button', { type: 'button', class: 'link', onclick: () => { mode = 'signin'; draw(); } }, 'Back to sign in') : null,
      mode === 'signin' ? h('button', { type: 'button', class: 'link', onclick: () => { mode = 'signup'; draw(); } }, 'First time? Create your account') : null,
      mode === 'signin' ? h('button', { type: 'button', class: 'link', onclick: () => { mode = 'reset'; draw(); } }, 'Forgot password') : null));
    slot.replaceChildren(form);
  };
  draw();
  return main;
}

// Demo mode: one click signs in as any example account.
function demoCard() {
  return h('section', { class: 'card demo-card' },
    h('h1', {}, 'Try the review site'),
    h('p', {}, 'The cases are real NHANES participants (public-use data) with reports from our earlier NutriOrion study; the accounts and their reviews are made up. Pick a role to sign in. What you do stays in this browser; ',
      'use "Reset demo" at the top to start over.'),
    h('div', { class: 'demo-accounts' }, api.demoAccounts().map((a) => h('button', {
      type: 'button', class: a.role === 'admin' ? 'demo-account admin' : 'demo-account',
      onclick: async () => { try { await api.signIn(a.email, a.password); } catch (e) { toast(errText(e), 'error'); } },
    }, h('strong', {}, a.name), h('span', {}, a.note)))),
    h('p', { class: 'muted small' }, 'Invited someone from Admin → People? Use "First time? Create your account" below with the email and invite code shown there.'));
}

export function setPasswordView(done) {
  const pw = h('input', { type: 'password', required: true, minlength: 8, autocomplete: 'new-password' });
  return h('main', { class: 'narrow' }, h('form', {
    class: 'card form',
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        await api.setPassword(pw.value);
        toast('Password updated.', 'ok');
        done();
      } catch (err) { toast(errText(err), 'error'); }
    },
  }, h('h1', {}, 'Choose a new password'), h('label', {}, 'New password (8+ characters)', pw),
  h('button', { type: 'submit', class: 'primary' }, 'Save password')));
}
