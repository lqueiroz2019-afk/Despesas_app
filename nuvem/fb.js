// Camada fina entre o app e o Firebase (login do Google + banco Firestore).
// O app só conversa com window.FB; se o Firebase não carregar (sem internet, bloqueio), o app segue funcionando só no aparelho.
const V = '11.0.2';
const B = 'https://www.gstatic.com/firebasejs/' + V + '/';
const CFG = {
  apiKey: 'AIzaSyCFk8z5Vaer5A30Pu36_DSvs9d0WLBZhcA',
  authDomain: 'despesas-app-lq.firebaseapp.com',
  projectId: 'despesas-app-lq',
  storageBucket: 'despesas-app-lq.firebasestorage.app',
  messagingSenderId: '556662147316',
  appId: '1:556662147316:web:7876cc60fa82705df436a1'
};
const PEDACO = 300000;   // foto da conferência: cada documento do Firestore aceita até 1 MB

async function carrega() {
  if (window.FB) return;
  try {
    const [A, Au, Fs] = await Promise.all([
      import(B + 'firebase-app.js'),
      import(B + 'firebase-auth.js'),
      import(B + 'firebase-firestore.js')
    ]);
    const app = A.getApps().length ? A.getApp() : A.initializeApp(CFG);
    const auth = Au.getAuth(app);
    let db;
    try {   // cópia local persistente: abre rápido e funciona sem internet
      db = Fs.initializeFirestore(app, { localCache: Fs.persistentLocalCache({ tabManager: Fs.persistentMultipleTabManager() }) });
    } catch (e) { db = Fs.getFirestore(app); }

    const col = n => Fs.collection(db, 'users', auth.currentUser.uid, n);
    const metaRef = () => Fs.doc(db, 'users', auth.currentUser.uid, 'meta', 'dados');
    const limpa = o => JSON.parse(JSON.stringify(o));   // o Firestore recusa valores "undefined"
    const comMeta = { includeMetadataChanges: true };

    window.FB = {
      aoMudarLogin: cb => Au.onAuthStateChanged(auth, u => cb(u ? { uid: u.uid, email: u.email } : null)),
      entrar: async () => {
        const p = new Au.GoogleAuthProvider();
        p.setCustomParameters({ prompt: 'select_account' });
        try { await Au.signInWithPopup(auth, p); }
        catch (e) {
          if (e && ['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(e.code)) await Au.signInWithRedirect(auth, p);
          else throw e;
        }
      },
      sair: () => Au.signOut(auth),

      // grava lançamentos, histórico e configurações juntos, num lote só (o app manda no máximo 200 lançamentos por vez)
      enviar: async (docs, hist, meta) => {
        const batch = Fs.writeBatch(db);
        docs.forEach(d => batch.set(Fs.doc(col('items'), d.id), limpa(d)));
        hist.forEach(h => { const { id, ...resto } = h; batch.set(Fs.doc(col('historico'), id), limpa(resto)); });
        if (meta) batch.set(metaRef(), limpa(meta));
        await batch.commit();
      },
      // leituras: se falharem, o erro sobe e o app tenta de novo (nunca grava histórico com "valor anterior" vazio por engano)
      obterItem: async id => { const s = await Fs.getDoc(Fs.doc(col('items'), id)); return s.exists() ? s.data() : null; },
      obterMeta: async () => { const s = await Fs.getDoc(metaRef()); return s.exists() ? s.data() : null; },

      // escuta mudanças. desde > 0: só o que foi gravado depois desse momento (economiza a cota gratuita de leituras)
      ouvir: (desde, onItens, onMeta, onErro) => {
        let off = [], caiu = false;
        const parar = () => { off.forEach(f => f()); off = []; };
        const erro = e => { if (caiu) return; caiu = true; parar(); onErro(e); };
        const q = desde > 0 ? Fs.query(col('items'), Fs.where('ts', '>', desde)) : col('items');
        off.push(Fs.onSnapshot(q, comMeta, snap => {
          const mud = snap.docChanges(comMeta).filter(c => !c.doc.metadata.hasPendingWrites).map(c => ({ tipo: c.type, id: c.doc.id, dados: c.doc.data() }));
          onItens(mud, { doServidor: !snap.metadata.fromCache });
        }, erro));
        off.push(Fs.onSnapshot(metaRef(), comMeta, s => {
          onMeta(s.exists() && !s.metadata.hasPendingWrites ? s.data() : null, { doServidor: !s.metadata.fromCache });
        }, erro));
        return () => { caiu = true; parar(); };
      },
      historico: async (n, itemId) => {
        const q = itemId ? Fs.query(col('historico'), Fs.where('itemId', '==', itemId)) : Fs.query(col('historico'), Fs.orderBy('t', 'desc'), Fs.limit(n));
        const s = await Fs.getDocs(q);
        return s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => b.t - a.t);
      },

      // fotos do ponto de conferência, divididas em pedaços; "manter" são os ids que continuam valendo
      gravarPonto: async (p, manter) => {
        const { z, ...info } = p, total = Math.max(1, Math.ceil(z.length / PEDACO));
        const velhos = (await Fs.getDocs(col('pontos'))).docs;
        const batch = Fs.writeBatch(db);
        velhos.forEach(d => { if (!manter.includes(d.data().ponto)) batch.delete(d.ref); });
        for (let k = 0; k < total; k++) batch.set(Fs.doc(col('pontos'), p.id + '_' + k), limpa({ ...info, ponto: p.id, k, total, z: z.slice(k * PEDACO, (k + 1) * PEDACO) }));
        await batch.commit();
      },
      lerPontos: async () => {
        const por = {};
        (await Fs.getDocs(col('pontos'))).docs.forEach(d => { const x = d.data(); (por[x.ponto] = por[x.ponto] || []).push(x); });
        return Object.values(por).filter(l => l.length === l[0].total).map(l => {
          l.sort((a, b) => a.k - b.k);
          const { ponto, k, total, z, ...info } = l[0];
          return { ...info, id: ponto, z: l.map(x => x.z).join('') };
        });
      }
    };
    window.FB_ERRO = '';
    window.dispatchEvent(new Event('fb-pronto'));
  } catch (e) {
    window.FB_ERRO = String((e && e.message) || e);
    window.dispatchEvent(new Event('fb-erro'));
  }
}
carrega();
window.addEventListener('online', carrega);   // abriu sem internet: tenta de novo quando ela voltar
