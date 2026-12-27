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

(async () => {
  try {
    const [A, Au, Fs] = await Promise.all([
      import(B + 'firebase-app.js'),
      import(B + 'firebase-auth.js'),
      import(B + 'firebase-firestore.js')
    ]);
    const app = A.initializeApp(CFG);
    const auth = Au.getAuth(app);
    let db;
    try {   // cópia local persistente: abre rápido e funciona sem internet
      db = Fs.initializeFirestore(app, { localCache: Fs.persistentLocalCache({ tabManager: Fs.persistentMultipleTabManager() }) });
    } catch (e) { db = Fs.getFirestore(app); }

    const uid = () => (auth.currentUser ? auth.currentUser.uid : null);
    const col = n => Fs.collection(db, 'users', uid(), n);
    const metaRef = () => Fs.doc(db, 'users', uid(), 'meta', 'dados');
    const limpa = o => JSON.parse(JSON.stringify(o));   // o Firestore recusa valores "undefined"

    window.FB = {
      usuario: () => {
        const u = auth.currentUser;
        return u ? { uid: u.uid, email: u.email, nome: u.displayName } : null;
      },
      aoMudarLogin: cb => Au.onAuthStateChanged(auth, u => cb(u ? { uid: u.uid, email: u.email, nome: u.displayName } : null)),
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

      // grava lançamentos, histórico e configurações juntos, em lotes (limite do Firestore: 500 operações por lote)
      enviar: async (docs, hist, meta) => {
        const ops = [];
        (docs || []).forEach(d => ops.push(['i', d]));
        (hist || []).forEach(h => ops.push(['h', h]));
        if (meta) ops.push(['m', meta]);
        for (let k = 0; k < ops.length; k += 400) {
          const batch = Fs.writeBatch(db);
          ops.slice(k, k + 400).forEach(([t, d]) => {
            if (t === 'i') batch.set(Fs.doc(col('items'), d.id), limpa(d));
            else if (t === 'h') { const { id, ...resto } = d; batch.set(Fs.doc(col('historico'), id), limpa(resto)); }
            else batch.set(metaRef(), limpa(d));
          });
          await batch.commit();
        }
      },
      obterItem: async id => {
        try { const s = await Fs.getDoc(Fs.doc(col('items'), id)); return s.exists() ? s.data() : null; } catch (e) { return null; }
      },
      obterMeta: async () => {
        try { const s = await Fs.getDoc(metaRef()); return s.exists() ? s.data() : null; } catch (e) { return null; }
      },
      // escuta mudanças feitas em outros aparelhos
      ouvir: (onItens, onMeta, onErro) => {
        const u1 = Fs.onSnapshot(col('items'), { includeMetadataChanges: true }, snap => {
          const mud = snap.docChanges().filter(c => !c.doc.metadata.hasPendingWrites).map(c => ({ tipo: c.type, id: c.doc.id, dados: c.doc.data() }));
          onItens(mud, { doServidor: !snap.metadata.fromCache });
        }, e => onErro && onErro(e));
        const u2 = Fs.onSnapshot(metaRef(), { includeMetadataChanges: true }, s => {
          onMeta(s.exists() && !s.metadata.hasPendingWrites ? s.data() : null, { doServidor: !s.metadata.fromCache, existe: s.exists() });
        }, e => onErro && onErro(e));
        return () => { u1(); u2(); };
      },
      historico: async n => {
        const q = Fs.query(col('historico'), Fs.orderBy('t', 'desc'), Fs.limit(n || 100));
        const s = await Fs.getDocs(q);
        return s.docs.map(d => ({ id: d.id, ...d.data() }));
      }
    };
    window.dispatchEvent(new Event('fb-pronto'));
  } catch (e) {
    window.FB_ERRO = String((e && e.message) || e);
    window.dispatchEvent(new Event('fb-erro'));
  }
})();
