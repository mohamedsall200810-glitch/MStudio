/* M-Studio — espace admin. Chargé uniquement quand on ouvre « Admin » (le SDK Firebase est lourd : les visiteurs ne le téléchargent pas). */
import { CONFIG, esc, fmtMru, effPrice, cleanUrl } from './lib.js';

const $ = (s, r = document) => r.querySelector(s);
let booting = null;

export function initAdmin(ctx) {
  if (!booting) booting = boot(ctx).catch((e) => {
    booting = null; // permet de réessayer à la prochaine ouverture
    throw e;
  });
  return booting;
}

async function boot(ctx) {
  const base = `https://www.gstatic.com/firebasejs/${CONFIG.sdkVersion}`;
  const [appMod, fs, authMod] = await Promise.all([
    import(`${base}/firebase-app.js`),
    import(`${base}/firebase-firestore.js`),
    import(`${base}/firebase-auth.js`),
  ]);
  const app = appMod.initializeApp(CONFIG.firebase);
  const db = fs.getFirestore(app);
  const auth = authMod.getAuth(app);

  const els = {
    status: $('#admin-status'),
    error: $('#admin-error'),
    loginForm: $('#admin-login-form'),
    logout: $('#admin-logout'),
    form: $('#product-form'),
    list: $('#admin-list'),
    submit: $('#p-submit'),
    cancel: $('#p-cancel'),
  };
  const f = {
    id: $('#edit-id'),
    title: $('#p-title'),
    category: $('#p-category'),
    price: $('#p-price'),
    promo: $('#p-promo'),
    format: $('#p-format'),
    popularity: $('#p-popularity'),
    image: $('#p-image'),
    video: $('#p-video'),
    desc: $('#p-desc'),
  };

  let unsubscribe = null;
  const showError = (msg) => {
    els.error.textContent = msg || '';
    els.error.classList.toggle('hidden', !msg);
  };
  const resetForm = () => {
    els.form.reset();
    f.id.value = '';
    els.submit.textContent = 'Enregistrer';
    els.cancel.hidden = true;
  };

  function renderList(products) {
    els.list.innerHTML = products
      .slice()
      .sort((a, b) => a.title.localeCompare(b.title, 'fr'))
      .map(
        (p) => `<div class="flex justify-between items-center gap-2 bg-[#060913] p-2.5 rounded-xl border border-white/10">
          <span class="min-w-0 truncate">${esc(p.title)} <span class="text-slate-400">(${fmtMru(effPrice(p))})</span>${p.video ? ' <span class="text-blue-300">▶</span>' : ''}</span>
          <span class="flex gap-2 shrink-0">
            <button type="button" data-edit="${esc(p.id)}" class="px-2 py-1 rounded bg-white/10 hover:bg-white/20">Modifier</button>
            <button type="button" data-del="${esc(p.id)}" class="px-2 py-1 rounded bg-red-600/30 hover:bg-red-600/50">Supprimer</button>
          </span></div>`,
      )
      .join('');
  }

  function startListening() {
    if (unsubscribe) return;
    unsubscribe = fs.onSnapshot(
      fs.collection(db, 'products'),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        ctx.setProducts(list);
        renderList(ctx.getProducts());
      },
      () => showError('Erreur de lecture Firestore.'),
    );
  }

  authMod.onAuthStateChanged(auth, (user) => {
    const logged = Boolean(user);
    els.status.textContent = logged ? `Connecté : ${user.email}` : 'Connexion requise';
    els.loginForm.hidden = logged;
    els.logout.hidden = !logged;
    els.form.hidden = !logged;
    els.list.hidden = !logged;
    if (logged) {
      renderList(ctx.getProducts());
      startListening();
    } else if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
  });

  els.loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    try {
      await authMod.signInWithEmailAndPassword(auth, $('#admin-email').value.trim(), $('#admin-password').value);
      $('#admin-password').value = '';
    } catch {
      showError('Accès admin refusé. Vérifiez l’e-mail et le mot de passe.');
    }
  });

  els.logout.addEventListener('click', () => authMod.signOut(auth));
  els.cancel.addEventListener('click', resetForm);

  els.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!auth.currentUser) return showError('Connexion admin requise.');
    showError('');
    const price = Number(f.price.value);
    const promo = f.promo.value ? Number(f.promo.value) : null;
    if (promo !== null && promo >= price) return showError('Le prix promo doit être inférieur au prix normal.');
    const payload = {
      title: f.title.value.trim(),
      category: f.category.value,
      price,
      promoPrice: promo,
      format: f.format.value,
      image: cleanUrl(f.image.value),
      video: f.video.value.trim(),
      description: f.desc.value.trim(),
      popularity: f.popularity.value === '' ? 50 : Number(f.popularity.value),
    };
    els.submit.disabled = true;
    try {
      if (f.id.value) await fs.updateDoc(fs.doc(db, 'products', f.id.value), payload);
      else await fs.addDoc(fs.collection(db, 'products'), { ...payload, createdAt: fs.serverTimestamp() });
      ctx.toast(f.id.value ? 'Modèle mis à jour ✓' : 'Modèle ajouté ✓');
      resetForm();
    } catch {
      showError("Enregistrement impossible. Vérifiez votre connexion et vos droits d'accès.");
    } finally {
      els.submit.disabled = false;
    }
  });

  els.list.addEventListener('click', async (e) => {
    const edit = e.target.closest('[data-edit]');
    const del = e.target.closest('[data-del]');
    if (edit) {
      const p = ctx.getProducts().find((x) => x.id === edit.dataset.edit);
      if (!p) return;
      f.id.value = p.id;
      f.title.value = p.title;
      f.category.value = p.category;
      f.price.value = p.price;
      f.promo.value = p.promoPrice || '';
      f.format.value = p.format || 'PPTX';
      f.popularity.value = p.popularity ?? '';
      f.image.value = p.image || '';
      f.video.value = p.video || '';
      f.desc.value = p.description || '';
      els.submit.textContent = 'Mettre à jour';
      els.cancel.hidden = false;
      els.form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (del && auth.currentUser && confirm('Supprimer ce produit ?')) {
      try {
        await fs.deleteDoc(fs.doc(db, 'products', del.dataset.del));
        ctx.toast('Modèle supprimé');
      } catch {
        showError('Suppression impossible.');
      }
    }
  });
}
