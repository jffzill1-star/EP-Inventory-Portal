import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  Firestore,
} from 'firebase/firestore';
import { getStorage, FirebaseStorage } from 'firebase/storage';
import {
  getAuth,
  Auth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile,
  signOut as firebaseSignOut,
} from 'firebase/auth';

const firebaseConfig = {
  apiKey: 'AIzaSyC6eTF4Y91lrmwM2s5bkZaiK-AO7PF_Y_M',
  authDomain: 'ep-inventory-portal.firebaseapp.com',
  projectId: 'ep-inventory-portal',
  storageBucket: 'ep-inventory-portal.firebasestorage.app',
  messagingSenderId: '178801786843',
  appId: '1:178801786843:web:4c8f32fa26b76a58c171fe',
  measurementId: 'G-9CB4340FGD',
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId
);

let db: Firestore | null = null;
let auth: Auth | null = null;
let storage: FirebaseStorage | null = null;

if (isFirebaseConfigured) {
  const isFirstInit = getApps().length === 0;
  const app = isFirstInit ? initializeApp(firebaseConfig) : getApp();

  if (isFirstInit) {
    try {
      db = initializeFirestore(app, {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      });
    } catch {
      db = getFirestore(app);
    }
  } else {
    db = getFirestore(app);
  }

  auth = getAuth(app);
  storage = getStorage(app);
}

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

const REDIRECT_FALLBACK_CODES = new Set([
  'auth/popup-blocked',
  'auth/cancelled-popup-request',
  'auth/operation-not-supported-in-this-environment',
  'auth/web-storage-unsupported',
]);

export const signInWithGoogle = async () => {
  if (!auth) throw new Error('Firebase Auth is not configured.');
  try {
    return await signInWithPopup(auth, googleProvider);
  } catch (err: any) {
    if (err?.code && REDIRECT_FALLBACK_CODES.has(err.code)) {
      await signInWithRedirect(auth, googleProvider);
      return null;
    }
    throw err;
  }
};

export const completeRedirectSignIn = async () => {
  if (!auth) return null;
  return await getRedirectResult(auth);
};

export const signInWithEmail = async (email: string, password: string) => {
  if (!auth) throw new Error('Firebase Auth is not configured.');
  return await signInWithEmailAndPassword(auth, email.trim(), password);
};

export const registerWithEmail = async (
  displayName: string,
  email: string,
  password: string
) => {
  if (!auth) throw new Error('Firebase Auth is not configured.');
  const credential = await createUserWithEmailAndPassword(
    auth,
    email.trim(),
    password
  );
  const cleanName = displayName.trim();
  if (cleanName) {
    await updateProfile(credential.user, { displayName: cleanName });
  }
  return credential;
};

export const resetPasswordForEmail = async (email: string) => {
  if (!auth) throw new Error('Firebase Auth is not configured.');
  return await sendPasswordResetEmail(auth, email.trim());
};

export const logOut = async () => {
  if (!auth) return;
  return await firebaseSignOut(auth);
};

export { db, auth, storage };