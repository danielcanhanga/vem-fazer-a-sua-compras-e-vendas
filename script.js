/* =====================================================
   SCRIPT DO SITE
   1. Utilitários   2. Conta (entrar, criar, código, recuperar)
   3. Loja (produtos, carrinho, vendas, perfil, imagem grande)
   ===================================================== */

/* ---------- 1. UTILITÁRIOS ---------- */
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
const money = n => Number(n).toLocaleString('pt-PT') + ' ' + LOJA.moeda;
const show = (el, text, type) => { el.textContent = text; el.className = 'msg ' + (type || ''); };

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const hashPass = (id, pass) => sha256(id + '|' + pass);

// Reduz a foto para não encher a memória do navegador
function resizeImage(file, max = 900, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        const s = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * s);
        c.height = Math.round(img.height * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// Imagem que não carrega: produto mostra o emoji, logótipo/banner desaparecem
document.addEventListener('error', e => {
  const el = e.target;
  if (!el || el.tagName !== 'IMG') return;
  if (el.classList.contains('photo') || el.classList.contains('thumb')) {
    const d = document.createElement('div');
    d.className = el.classList.contains('photo') ? 'icon' : 'rec-icon';
    d.textContent = el.dataset.icon || '🛍️';
    el.replaceWith(d);
  } else if ('hide' in el.dataset) el.style.display = 'none';
}, true);

// Mostrar / ocultar palavra-passe
document.querySelectorAll('.eye').forEach(btn => btn.addEventListener('click', () => {
  const i = $(btn.dataset.target);
  i.type = i.type === 'password' ? 'text' : 'password';
}));

const getUsers = () => read('users', []);
const saveUsers = u => write('users', u);
const getSession = () => read('session', null);
const currentUser = () => { const s = getSession(); return s && getUsers().find(u => u.email === s.email); };

/* ---------- 2. CONTA ---------- */
function parseContact(raw) {
  raw = raw.trim();
  if (raw.includes('@')) {
    const v = raw.toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? { type: 'email', id: v } : null;
  }
  let d = raw.replace(/[\s\-().]/g, '').replace(/^\+/, '').replace(/^00/, '');
  if (!/^\d+$/.test(d)) return null;
  if (/^9\d{8}$/.test(d)) d = '244' + d;           // número angolano sem indicativo
  return /^\d{9,15}$/.test(d) ? { type: 'phone', id: d } : null;
}

const FORMS = ['login', 'register', 'verify', 'forgot', 'reset'];
const go = which => { FORMS.forEach(f => $(f + 'Form').hidden = f !== which); scrollTo(0, 0); };
const viewFromHash = () => ({ '#registo': 'register', '#recuperar': 'forgot' }[location.hash] || 'login');

let pending = null; // { code, expires, tries, contact, user, mode }
const CODE_MINUTES = 10, MAX_TRIES = 5;
const newCode = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');

async function sendCode(contact, name, code) {
  if (contact.type === 'email') {
    if (!window.emailjs || EMAIL.publicKey.startsWith('SUA_')) throw new Error('config');
    await emailjs.send(EMAIL.serviceId, EMAIL.templateAuth,
      { to_email: contact.id, to_name: name, code, loja: LOJA.nome }, { publicKey: EMAIL.publicKey });
  } else {
    if (!SMS.endpoint) throw new Error('config');
    const r = await fetch(SMS.endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: '+' + contact.id, message: `${LOJA.nome}: o seu código de verificação é ${code}` })
    });
    if (!r.ok) throw new Error('send');
  }
}

// mode: 'register' (conta nova) ou 'reset' (esqueci a palavra-passe)
async function startVerification(contact, user, mode) {
  const vMsg = $('verifyMsg');
  const code = newCode();
  pending = { code, expires: Date.now() + CODE_MINUTES * 60000, tries: 0, contact, user, mode };
  $('verifyCode').value = '';
  const destino = contact.type === 'email' ? contact.id : '+' + contact.id;
  $('verifyInfo').textContent = `Enviámos um código de 6 dígitos para ${destino}. Válido por ${CODE_MINUTES} minutos.`;
  go('verify');
  show(vMsg, 'A enviar código...', 'ok');
  try {
    await sendCode(contact, user.name, code);
    show(vMsg, 'Código enviado!', 'ok');
  } catch (err) {
    if (err.message === 'config' && SMS.mostrarCodigoNoEcra)
      show(vMsg, `MODO TESTE (envio não configurado). O seu código é: ${code}`, 'ok');
    else if (err.message === 'config') show(vMsg, 'O envio de códigos ainda não está configurado neste site.', 'error');
    else show(vMsg, 'Não foi possível enviar o código. Tente reenviar.', 'error');
  }
}

function startSession(user) {
  write('session', { name: user.name, email: user.email });
  history.replaceState(null, '', location.pathname + location.search);
  $('authView').hidden = true;
  $('shopView').hidden = false;
  initShop();
}

window.addEventListener('hashchange', () => { if (!pending && !$('authView').hidden) go(viewFromHash()); });

// Lembrar email/telemóvel
const loginEmail = $('loginEmail');
const remembered = localStorage.getItem('rememberedEmail');
if (remembered) { loginEmail.value = remembered; $('remember').checked = true; }

// Entrar (sem código)
$('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const msg = $('loginMsg');
  const contact = parseContact(loginEmail.value);
  if (!contact) return show(msg, 'Escreva um email ou número de telemóvel válido.', 'error');
  const user = getUsers().find(u => u.email === contact.id);
  if (!user) {
    show(msg, 'Não encontrámos uma conta com este contacto. A abrir a criação de conta...', 'error');
    setTimeout(() => { $('regContact').value = loginEmail.value.trim(); location.hash = '#registo'; go('register'); }, 1400);
    return;
  }
  if (user.password !== await hashPass(contact.id, $('loginPassword').value))
    return show(msg, 'Palavra-passe incorreta.', 'error');
  if ($('remember').checked) localStorage.setItem('rememberedEmail', loginEmail.value.trim());
  else localStorage.removeItem('rememberedEmail');
  show(msg, 'Bem-vindo! A abrir a loja...', 'ok');
  startSession(user);
});

// Criar conta (pede código só aqui)
$('registerForm').addEventListener('submit', async e => {
  e.preventDefault();
  const msg = $('regMsg');
  const name = $('regName').value.trim();
  const contact = parseContact($('regContact').value);
  const pass = $('regPassword').value;
  if (!contact) return show(msg, 'Escreva um email ou número de telemóvel válido.', 'error');
  if (pass.length < 6) return show(msg, 'A palavra-passe precisa de pelo menos 6 caracteres.', 'error');
  if (pass !== $('regConfirm').value) return show(msg, 'As palavras-passe não coincidem.', 'error');
  if (getUsers().some(u => u.email === contact.id)) return show(msg, 'Este contacto já está registado. Faça login.', 'error');
  let avatar = '';
  const af = $('regAvatar').files[0];
  if (af) { try { avatar = await resizeImage(af, 200); } catch {} }
  const user = { name, email: contact.id, type: contact.type, password: await hashPass(contact.id, pass), avatar };
  show(msg, '', '');
  startVerification(contact, user, 'register');   // a conta só é criada depois de confirmar o código
});

// Confirmar código
$('verifyForm').addEventListener('submit', e => {
  e.preventDefault();
  const msg = $('verifyMsg');
  if (!pending) return show(msg, 'Verificação expirada. Volte atrás.', 'error');
  if (Date.now() > pending.expires) return show(msg, 'O código expirou. Peça um novo.', 'error');
  if (pending.tries >= MAX_TRIES) return show(msg, 'Demasiadas tentativas. Peça um novo código.', 'error');
  pending.tries++;
  if ($('verifyCode').value.trim() !== pending.code) return show(msg, 'Código incorreto.', 'error');
  const { user, mode } = pending;
  if (mode === 'register') {
    pending = null;
    const users = getUsers(); users.push(user);
    if (!saveUsers(users)) return show(msg, 'Sem espaço no navegador. Tente sem foto de perfil.', 'error');
    show(msg, 'Verificado! A abrir a loja...', 'ok');
    startSession(user);
  } else {
    pending.verified = true;                       // recuperação: agora escolhe a nova palavra-passe
    go('reset');
  }
});
$('resendCode').addEventListener('click', e => { e.preventDefault(); if (pending) startVerification(pending.contact, pending.user, pending.mode); });
$('cancelVerify').addEventListener('click', e => { e.preventDefault(); pending = null; location.hash = ''; go('login'); });

// Esqueci a palavra-passe: pedir código
$('forgotForm').addEventListener('submit', e => {
  e.preventDefault();
  const msg = $('forgotMsg');
  const contact = parseContact($('forgotContact').value);
  if (!contact) return show(msg, 'Escreva um email ou número de telemóvel válido.', 'error');
  const user = getUsers().find(u => u.email === contact.id);
  if (!user) return show(msg, 'Não existe conta com este contacto.', 'error');
  show(msg, '', '');
  startVerification(contact, user, 'reset');
});

// Guardar nova palavra-passe
$('resetForm').addEventListener('submit', async e => {
  e.preventDefault();
  const msg = $('resetMsg');
  if (!pending || !pending.verified) { go('forgot'); return; }
  const p1 = $('newPass').value;
  if (p1.length < 6) return show(msg, 'A palavra-passe precisa de pelo menos 6 caracteres.', 'error');
  if (p1 !== $('newPass2').value) return show(msg, 'As palavras-passe não coincidem.', 'error');
  const users = getUsers();
  const u = users.find(x => x.email === pending.user.email);
  u.password = await hashPass(u.email, p1);
  saveUsers(users);
  pending = null;
  $('newPass').value = $('newPass2').value = '';
  show(msg, 'Palavra-passe alterada!', 'ok');
  setTimeout(() => { show(msg, '', ''); location.hash = ''; go('login'); show($('loginMsg'), 'Palavra-passe alterada. Já pode entrar.', 'ok'); }, 1200);
});

/* ---------- 3. LOJA ---------- */
const ICONES = ['🛍️', '📱', '💻', '🎧', '👕', '👟', '🏠', '🍞', '🚗', '📦', '🎁'];
let ME = null, cartKey = '', shopStarted = false;
let nuvemProdutos = [];
let fdb = null, fauth = null;
try {
  firebase.initializeApp(FIREBASE);
  fdb = firebase.firestore();
  fauth = firebase.auth();
} catch (e) { console.error('Firebase:', e); }

function novidadesHTML(filtering) {
  if (filtering || !nuvemProdutos.length) return '';
  const novos = nuvemProdutos.slice(0, 6);
  return `<section class="cat-block"><h3 class="cat-title"><span>🆕</span> Novidades <small>últimos publicados</small></h3>
    <div class="grid">${novos.map(p => productCard(p, false)).join('')}</div></section>`;
}
const allProducts = () => [
  ...PRODUTOS.map(p => ({ ...p, seller: LOJA.nome, sellerId: 'loja' })),
  ...nuvemProdutos
];
const findProduct = id => allProducts().find(p => String(p.id) === String(id));
const getCart = () => read(cartKey, []);
const setCart = c => { write(cartKey, c); renderCart(); };

const avatarHTML = (u, size) => u.avatar
  ? `<img class="avatar ${size}" src="${esc(u.avatar)}" alt="">`
  : `<span class="avatar ${size}">${esc((u.name || '?')[0].toUpperCase())}</span>`;

function productCard(p, own) {
  const media = p.image
    ? `<img class="photo" src="${esc(p.image)}" data-icon="${esc(p.icon)}" data-zoom="${esc(p.id)}" alt="${esc(p.name)}" loading="lazy">`
    : `<div class="icon">${esc(p.icon || '🛍️')}</div>`;
  const action = own
    ? `<button class="btn danger" data-del="${esc(p.id)}">Remover</button>`
    : p.sellerId === ME.email ? '' : `<button class="btn" data-add="${esc(p.id)}">Adicionar ao carrinho</button>`;
  return `<article class="card">${media}
    <span class="cat">${esc(p.category)}</span><h3>${esc(p.name)}</h3>
    <p>${esc(p.desc)}</p><div class="price">${money(p.price)}</div>
    <span class="seller">Vendedor: ${esc(p.seller)}</span>${action}</article>`;
}

const CAT_ICONES = { 'Eletrónicos': '🔌', 'Roupa': '👕', 'Casa': '🏠', 'Veículos': '🏍️', 'Carros': '🚗', 'Alimentos': '🍞', 'Outros': '📦' };
const catId = i => 'cat-' + i;

// Cada categoria aparece no seu próprio bloco, pela ordem de LOJA.categorias
function renderStore() {
  const q = $('search').value.trim().toLowerCase(), cat = $('categoryFilter').value;
  const filtering = !!(q || cat);
  const list = allProducts().filter(p => (!cat || p.category === cat) && (!q || (p.name + ' ' + p.desc).toLowerCase().includes(q)));
  if (!list.length) { $('grid').innerHTML = '<p class="empty">Nenhum produto encontrado.</p>'; return; }
  const cats = [...LOJA.categorias, ...new Set(list.map(p => p.category).filter(c => !LOJA.categorias.includes(c)))];
  $('grid').innerHTML = novidadesHTML(filtering) + cats.map((c, i) => {
    const items = list.filter(p => p.category === c);
    if (!items.length && filtering) return '';
    return `<section class="cat-block" id="${catId(i)}">
      <h3 class="cat-title"><span>${CAT_ICONES[c] || '📦'}</span> ${esc(c)} <small>${items.length} ${items.length === 1 ? 'produto' : 'produtos'}</small></h3>
      ${items.length ? `<div class="grid">${items.map(p => productCard(p, false)).join('')}</div>` : '<p class="empty">Ainda sem produtos nesta categoria.</p>'}
    </section>`;
  }).join('');
}
function renderMine() {
  const list = nuvemProdutos.filter(p => p.sellerId === ME.email);
  $('myGrid').innerHTML = list.length ? list.map(p => productCard(p, true)).join('') : '<p class="empty">Ainda não publicou produtos. Vá ao separador Vender.</p>';
}

function renderCart() {
  const cart = getCart().filter(i => findProduct(i.id));
  let total = 0, count = 0;
  $('cartList').innerHTML = cart.length ? cart.map(i => {
    const p = findProduct(i.id); total += p.price * i.qty; count += i.qty;
    const thumb = p.image ? `<img class="thumb" src="${esc(p.image)}" data-icon="${esc(p.icon)}" data-zoom="${esc(p.id)}" alt="">` : `<span class="rec-icon">${esc(p.icon)}</span>`;
    return `<div class="cart-item">${thumb}<div class="info"><strong>${esc(p.name)}</strong><br>${money(p.price)}</div>
      <button data-dec="${esc(p.id)}" aria-label="Menos">−</button><b>${i.qty}</b>
      <button data-inc="${esc(p.id)}" aria-label="Mais">+</button>
      <button data-rm="${esc(p.id)}" aria-label="Remover">🗑</button></div>`;
  }).join('') : '<p class="empty">O carrinho está vazio.</p>';
  $('cartTotal').textContent = money(total);
  $('cartCount').textContent = count;
  $('checkout').disabled = !cart.length;
}

function recHTML(o, who) {
  const d = new Date(o.date).toLocaleString('pt-PT');
  return `<div class="rec"><span class="rec-icon">${esc(o.icon)}</span>
    <div class="info"><strong>${esc(o.name)}</strong> × ${o.qty}<br><span class="seller">${who}: ${esc(o.counterpart)} · ${d}</span></div>
    <strong>${money(o.price * o.qty)}</strong></div>`;
}
function renderHistory() {
  const orders = read('orders', []);
  const sales = orders.filter(o => o.sellerId === ME.email);
  const buys = orders.filter(o => o.buyerId === ME.email);
  $('salesList').innerHTML = sales.length ? sales.map(o => recHTML({ ...o, counterpart: o.buyerName }, 'Comprador')).join('') : '<p class="empty">Ainda sem vendas.</p>';
  $('purchasesList').innerHTML = buys.length ? buys.map(o => recHTML({ ...o, counterpart: o.seller }, 'Vendedor')).join('') : '<p class="empty">Ainda sem compras.</p>';
}

function renderProfile() {
  ME = currentUser() || ME;
  $('profileAvatar').innerHTML = avatarHTML(ME, 'lg');
  $('topAvatar').innerHTML = avatarHTML(ME, 'sm');
  $('profileName').textContent = ME.name;
  $('profileEmail').textContent = ME.type === 'phone' ? '+' + ME.email : ME.email;
  $('userName').textContent = ME.name.split(' ')[0];
}

// Lightbox
function openLightbox(id) {
  const p = findProduct(id); if (!p || !p.image) return;
  $('lbImg').src = p.image; $('lbImg').classList.remove('zoomed');
  $('lbCap').innerHTML = `${esc(p.name)}<small>${money(p.price)}</small>`;
  $('lightbox').hidden = false;
}
const closeLightbox = () => { $('lightbox').hidden = true; };

function setTab(name) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.panel').forEach(p => p.classList.toggle('active', p.id === name));
  if (name === 'loja') renderStore();
  if (name === 'meus') renderMine();
  if (name === 'historico') renderHistory();
  if (name === 'carrinho') renderCart();
  scrollTo(0, 0);
}

function initShop() {
  ME = currentUser();
  if (!ME) { localStorage.removeItem('session'); location.reload(); return; }
  cartKey = 'cart_' + ME.email;
  $('storeName').textContent = LOJA.nome;
  renderProfile(); renderStore(); renderCart(); setTab('loja');
  if (shopStarted) return;
  shopStarted = true;
   if (fdb) fdb.collection('produtos').orderBy('criado', 'desc').limit(200).onSnapshot(snap => {
  nuvemProdutos = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  renderStore(); renderMine(); renderCart();
}, err => console.error(err));

  // categorias e ícones
  $('categoryFilter').innerHTML = '<option value="">Todas as categorias</option>' + LOJA.categorias.map(c => `<option>${esc(c)}</option>`).join('');
  $('pCategory').innerHTML = LOJA.categorias.map(c => `<option>${esc(c)}</option>`).join('');
  $('pIcon').innerHTML = ICONES.map(i => `<option>${i}</option>`).join('');

  $('catChips').innerHTML = LOJA.categorias.map((c, i) => `<button type="button" class="chip" data-goto="${i}">${CAT_ICONES[c] || '📦'} ${esc(c)}</button>`).join('');
  $('catChips').addEventListener('click', e => {
    const b = e.target.closest('[data-goto]'); if (!b) return;
    $('search').value = ''; $('categoryFilter').value = ''; renderStore();
    $(catId(b.dataset.goto))?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => setTab(t.dataset.tab)));
  $('search').addEventListener('input', renderStore);
  $('categoryFilter').addEventListener('change', renderStore);
  $('logout').addEventListener('click', () => { localStorage.removeItem('session'); location.reload(); });

  // Cliques nos produtos (loja e meus produtos)
  const productClicks = e => {
    const add = e.target.closest('[data-add]'), del = e.target.closest('[data-del]'), zoom = e.target.closest('[data-zoom]');
    if (zoom) return openLightbox(zoom.dataset.zoom);
    if (add) {
      const cart = getCart(), it = cart.find(i => String(i.id) === add.dataset.add);
      it ? it.qty++ : cart.push({ id: add.dataset.add, qty: 1 });
      setCart(cart);
      add.textContent = '✓ Adicionado'; setTimeout(() => add.textContent = 'Adicionar ao carrinho', 1000);
    }
    if (del && confirm('Remover este produto?')) {
  fdb.collection('produtos').doc(del.dataset.del).delete()
    .catch(() => alert('Não foi possível remover. Só pode remover no mesmo navegador onde publicou.'));
}
  };
  $('grid').addEventListener('click', productClicks);
  $('myGrid').addEventListener('click', productClicks);

  // Carrinho
  $('cartList').addEventListener('click', e => {
    const b = e.target.closest('button,[data-zoom]'); if (!b) return;
    if (b.dataset.zoom) return openLightbox(b.dataset.zoom);
    let cart = getCart();
    const id = b.dataset.inc || b.dataset.dec || b.dataset.rm;
    const it = cart.find(i => String(i.id) === id); if (!it) return;
    if (b.dataset.inc) it.qty++;
    if (b.dataset.dec) it.qty--;
    if (b.dataset.rm || it.qty < 1) cart = cart.filter(i => i !== it);
    setCart(cart);
  });
  $('checkout').addEventListener('click', async () => {
    const cart = getCart().filter(i => findProduct(i.id));
    if (!cart.length) return;
    const orders = read('orders', []), date = Date.now();
    let total = 0, linhas = [];
    cart.forEach(i => {
      const p = findProduct(i.id); total += p.price * i.qty; linhas.push(`${i.qty}x ${p.name} - ${money(p.price * i.qty)}`);
      orders.push({ id: date + '-' + p.id, date, name: p.name, icon: p.icon, price: p.price, qty: i.qty,
        seller: p.seller, sellerId: p.sellerId, buyerId: ME.email, buyerName: ME.name });
    });
    write('orders', orders); setCart([]);
    const texto = `Olá! Sou ${ME.name} e quero finalizar a compra:\n${linhas.join('\n')}\nTotal: ${money(total)}`;
    $('cartMsg').className = 'msg ok';
    $('cartMsg').innerHTML = `Compra registada! <a class="wa" target="_blank" rel="noopener" href="https://wa.me/${LOJA.whatsapp}?text=${encodeURIComponent(texto)}">Enviar pedido por WhatsApp</a>`;
    if (ME.type === 'email' && window.emailjs && !EMAIL.publicKey.startsWith('SUA_')) {
      emailjs.send(EMAIL.serviceId, EMAIL.templateId, { to_email: ME.email, to_name: ME.name, pedido: linhas.join('\n'), total: money(total), loja: LOJA.nome, email_dono: EMAIL.emailDono },
        { publicKey: EMAIL.publicKey }).catch(() => {});
    }
  });
  // Vender
  $('pImage').addEventListener('change', async () => {
    const f = $('pImage').files[0], pv = $('preview');
    if (!f) { pv.hidden = true; return; }
    try { pv.src = await resizeImage(f, 700,0.7); pv.hidden = false; } catch { pv.hidden = true; }
  });
 $('sellForm').addEventListener('submit', async e => {
  e.preventDefault();
  const msg = $('sellMsg');
  if (!fdb) return show(msg, 'Ligação à base de dados indisponível.', 'error');
  show(msg, 'A publicar...', 'ok');
  try {
    const cred = await fauth.signInAnonymously();
    await fdb.collection('produtos').add({
      name: $('pName').value.trim(), price: Number($('pPrice').value),
      category: $('pCategory').value, icon: $('pIcon').value,
      image: $('preview').hidden ? '' : $('preview').src,
      desc: $('pDesc').value.trim(), seller: ME.name, sellerId: ME.email,
      sellerUid: cred.user.uid,
      criado: firebase.firestore.FieldValue.serverTimestamp()
    });
    $('sellForm').reset(); $('preview').hidden = true;
    show(msg, 'Produto publicado!', 'ok');
    setTimeout(() => show(msg, '', ''), 2500);
  } catch (err) {
    console.error(err);
    show(msg, 'Não foi possível publicar. Tente com uma foto menor.', 'error');
  }
});

  // Perfil
  const saveAvatar = avatar => {
    const users = getUsers(), u = users.find(x => x.email === ME.email);
    u.avatar = avatar;
    show($('profileMsg'), saveUsers(users) ? 'Foto atualizada!' : 'Sem espaço no navegador.', saveUsers(users) ? 'ok' : 'error');
    renderProfile();
  };
  $('avatarInput').addEventListener('change', async () => {
    const f = $('avatarInput').files[0]; if (!f) return;
    try { saveAvatar(await resizeImage(f, 200)); } catch { show($('profileMsg'), 'Imagem inválida.', 'error'); }
  });
  $('removeAvatar').addEventListener('click', () => saveAvatar(''));

  // Lightbox
  $('lbClose').addEventListener('click', closeLightbox);
  $('lightbox').addEventListener('click', e => { if (e.target === $('lightbox')) closeLightbox(); });
  $('lbImg').addEventListener('click', () => $('lbImg').classList.toggle('zoomed'));
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeLightbox(); });
}


// Vídeo do topo: força o arranque e mostra aviso se o ficheiro não existir
(() => {
  const v = $('videoProdutos'); if (!v) return;
  v.muted = true;
  const erro = () => { v.hidden = true; $('videoErro').hidden = false; };
  v.addEventListener('error', erro);
  const tentar = () => v.play().catch(() => {});
  v.addEventListener('loadeddata', tentar);
  tentar();
  document.addEventListener('click', tentar, { once: true });
})();

/* ---------- ARRANQUE ---------- */
if (currentUser()) { $('shopView').hidden = false; initShop(); }
else { localStorage.removeItem('session'); $('authView').hidden = false; go(viewFromHash()); }
