// Module đồng bộ Google (Firebase Auth + Firestore) — Zero-build ESM, chạy cả Local lẫn GitHub Pages
const FB_VER = '11.4.0';
const LS_FB_CFG = 'airdpod_firebase_config_v1';

export const FIRESTORE_RULES_SNIPPET = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{userId}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
  }
}`;

export function isConfigValid(cfg) {
  return Boolean(cfg && cfg.apiKey && cfg.authDomain && cfg.projectId && cfg.appId);
}

export function getSavedFirebaseConfig() {
  const fileCfg = window.AIRDPOD_FIREBASE_CONFIG;
  if (isConfigValid(fileCfg)) {
    return { config: fileCfg, source: 'file' };
  }
  try {
    const raw = localStorage.getItem(LS_FB_CFG);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (isConfigValid(parsed)) return { config: parsed, source: 'localStorage' };
    }
  } catch {
    // ignore
  }
  return { config: null, source: 'none' };
}

// Chấp nhận cả JSON lẫn đoạn JS copy thẳng từ Firebase Console: const firebaseConfig = { apiKey: "...", ... };
export function parseFirebaseConfigInput(rawText) {
  const text = String(rawText || '').trim();
  if (!text) throw new Error('Bạn chưa dán firebaseConfig.');
  try {
    const j = JSON.parse(text);
    if (isConfigValid(j)) return j;
  } catch {
    // fallback parse JS object literal
  }
  const fields = ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId'];
  const out = {};
  for (const key of fields) {
    const re = new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`);
    const m = text.match(re);
    if (m) out[key] = m[1].trim();
  }
  if (!isConfigValid(out)) {
    throw new Error('Thiếu thông tin bắt buộc (cần tối thiểu apiKey, authDomain, projectId, appId).');
  }
  return out;
}

export function saveLocalFirebaseConfig(cfg) {
  localStorage.setItem(LS_FB_CFG, JSON.stringify(cfg));
}

export function clearLocalFirebaseConfig() {
  localStorage.removeItem(LS_FB_CFG);
}

export function createCloudSync({ getLocalSnapshot, applyCloudSnapshot, onStatusChange }) {
  let app = null;
  let auth = null;
  let db = null;
  let fbAuth = null;
  let fbFs = null;
  let currentUser = null;
  let unsubDoc = null;
  let pushTimer = null;
  let lastCloudUpdatedAt = '';
  let applyingRemote = false;

  const notify = (patch) => {
    onStatusChange?.({
      configured: Boolean(getSavedFirebaseConfig().config),
      user: currentUser
        ? {
            uid: currentUser.uid,
            email: currentUser.email || '',
            displayName: currentUser.displayName || currentUser.email || 'Google User',
            photoURL: currentUser.photoURL || '',
          }
        : null,
      ...patch,
    });
  };

  async function initSdk() {
    if (app && auth && db) return true;
    const { config } = getSavedFirebaseConfig();
    if (!config) {
      notify({ status: 'unconfigured', message: 'Chưa cấu hình Firebase' });
      return false;
    }
    notify({ status: 'loading', message: 'Đang kết nối Firebase...' });
    const [appMod, authMod, fsMod] = await Promise.all([
      import(`https://www.gstatic.com/firebasejs/${FB_VER}/firebase-app.js`),
      import(`https://www.gstatic.com/firebasejs/${FB_VER}/firebase-auth.js`),
      import(`https://www.gstatic.com/firebasejs/${FB_VER}/firebase-firestore.js`),
    ]);
    fbAuth = authMod;
    fbFs = fsMod;
    app = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(config);
    auth = fbAuth.getAuth(app);
    db = fbFs.getFirestore(app);

    fbAuth.onAuthStateChanged(auth, async (user) => {
      currentUser = user || null;
      if (unsubDoc) {
        unsubDoc();
        unsubDoc = null;
      }
      if (!user) {
        notify({ status: 'signed_out', message: 'Chưa đăng nhập Google' });
        return;
      }
      notify({ status: 'syncing', message: `Đang đồng bộ (${user.email})...` });
      await attachUserDoc(user);
    });
    return true;
  }

  function userDocRef(uid) {
    return fbFs.doc(db, 'users', uid, 'airdpod', 'state');
  }

  async function attachUserDoc(user) {
    const ref = userDocRef(user.uid);
    try {
      const snap = await fbFs.getDoc(ref);
      if (snap.exists()) {
        const cloudData = snap.data();
        lastCloudUpdatedAt = cloudData.updatedAt || '';
        applyingRemote = true;
        try {
          await applyCloudSnapshot(cloudData);
        } finally {
          applyingRemote = false;
        }
        notify({ status: 'synced', message: 'Đã đồng bộ Google Cloud', updatedAt: lastCloudUpdatedAt });
      } else {
        await pushNow();
      }

      // Lắng nghe thay đổi realtime từ máy khác / điện thoại
      unsubDoc = fbFs.onSnapshot(
        ref,
        async (docSnap) => {
          if (!docSnap.exists()) return;
          const cloudData = docSnap.data();
          if (cloudData.updatedAt && cloudData.updatedAt === lastCloudUpdatedAt) return;
          lastCloudUpdatedAt = cloudData.updatedAt || '';
          applyingRemote = true;
          try {
            await applyCloudSnapshot(cloudData);
          } finally {
            applyingRemote = false;
          }
          notify({ status: 'synced', message: 'Vừa cập nhật từ máy khác', updatedAt: lastCloudUpdatedAt });
        },
        (err) => {
          notify({ status: 'error', message: `Lỗi realtime sync: ${err?.message || err}` });
        },
      );
    } catch (err) {
      const msg = err?.code === 'permission-denied'
        ? 'Thiếu quyền Firestore Rules (hãy dán Rules trong bảng hướng dẫn).'
        : (err?.message || String(err));
      notify({ status: 'error', message: msg });
    }
  }

  async function signInGoogle() {
    const ok = await initSdk();
    if (!ok) throw new Error('Chưa cấu hình Firebase. Hãy dán firebaseConfig trước.');
    const provider = new fbAuth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await fbAuth.signInWithPopup(auth, provider);
    } catch (err) {
      if (err?.code === 'auth/popup-blocked') {
        await fbAuth.signInWithRedirect(auth, provider);
        return;
      }
      throw err;
    }
  }

  async function signOutGoogle() {
    if (!auth || !fbAuth) return;
    if (unsubDoc) {
      unsubDoc();
      unsubDoc = null;
    }
    await fbAuth.signOut(auth);
  }

  async function pushNow() {
    if (!currentUser || !db || !fbFs || applyingRemote) return false;
    const payload = getLocalSnapshot();
    const updatedAt = new Date().toISOString();
    lastCloudUpdatedAt = updatedAt;
    const docData = {
      version: 1,
      updatedAt,
      airdrops: payload.airdrops || [],
      wallets: payload.wallets || [],
      networks: payload.networks || [],
      completions: payload.completions || {},
      toolProposals: payload.toolProposals || [],
    };
    notify({ status: 'syncing', message: 'Đang lưu lên Google Cloud...' });
    try {
      await fbFs.setDoc(userDocRef(currentUser.uid), docData, { merge: false });
      notify({ status: 'synced', message: 'Đã đồng bộ Google Cloud', updatedAt });
      return true;
    } catch (err) {
      notify({ status: 'error', message: `Lỗi lưu Cloud: ${err?.message || err}` });
      return false;
    }
  }

  function schedulePush() {
    if (!currentUser || applyingRemote) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => {
      pushNow().catch(() => {});
    }, 800);
  }

  async function pullNow() {
    if (!currentUser || !db || !fbFs) return false;
    notify({ status: 'syncing', message: 'Đang tải từ Google Cloud...' });
    const snap = await fbFs.getDoc(userDocRef(currentUser.uid));
    if (!snap.exists()) {
      notify({ status: 'synced', message: 'Cloud chưa có dữ liệu — bấm Đẩy lên Cloud.' });
      return false;
    }
    const cloudData = snap.data();
    lastCloudUpdatedAt = cloudData.updatedAt || '';
    applyingRemote = true;
    try {
      await applyCloudSnapshot(cloudData);
    } finally {
      applyingRemote = false;
    }
    notify({ status: 'synced', message: 'Đã tải dữ liệu mới nhất từ Cloud', updatedAt: lastCloudUpdatedAt });
    return true;
  }

  return {
    init: initSdk,
    signInGoogle,
    signOutGoogle,
    pushNow,
    pullNow,
    schedulePush,
    isSignedIn: () => Boolean(currentUser),
  };
}
