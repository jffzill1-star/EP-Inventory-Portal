import React, { createContext, useContext, useEffect, useState } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import {
  doc,
  setDoc,
  updateDoc,
  onSnapshot,
  serverTimestamp,
} from 'firebase/firestore';
import {
  auth,
  db,
  isFirebaseConfigured,
  signInWithGoogle,
  completeRedirectSignIn,
  signInWithEmail,
  registerWithEmail,
  resetPasswordForEmail,
  logOut,
} from '../lib/firebase';
import { UserRole } from '../types/inventory';

interface AuthContextType {
  user: User | null;
  role: UserRole;
  loading: boolean;
  signingIn: boolean;
  loginWithGoogle: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerAccount: (displayName: string, email: string, password: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<boolean>;
  logout: () => Promise<void>;
  error: string | null;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const VALID_ROLES: UserRole[] = [
  'Pending',
  'Staff',
  'Inventory Coordinator',
  'Administrator',
];

function formatAuthError(err: any): string {
  const code = err?.code || '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Double-check your credentials or tap "Forgot password?" below.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Switch to "Sign In" or use "Continue with Google".';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many failed attempts. Wait a moment or reset your password.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before completing. Please try again.';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not enabled yet in Firebase Console → Authentication → Sign-in method.';
    default:
      return err?.message || 'Authentication failed. Please try again.';
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [role, setRole] = useState<UserRole>('Pending');
  const [loading, setLoading] = useState<boolean>(true);
  const [signingIn, setSigningIn] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const clearError = () => setError(null);

  useEffect(() => {
    if (!isFirebaseConfigured || !auth) {
      setLoading(false);
      return;
    }

    completeRedirectSignIn().catch((err: any) => {
      console.error('Redirect Sign-In Error:', err);
      setError(formatAuthError(err));
    });

    let unsubscribeProfile: (() => void) | null = null;
    const LOGIN_STAMP_INTERVAL_MS = 24 * 60 * 60 * 1000;

    const unsubscribeAuth = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);

      if (unsubscribeProfile) {
        unsubscribeProfile();
        unsubscribeProfile = null;
      }

      if (!currentUser || !db) {
        setRole('Pending');
        setLoading(false);
        return;
      }

      const userRef = doc(db, 'users', currentUser.uid);
      let profileChecked = false;

      unsubscribeProfile = onSnapshot(
        userRef,
        (snapshot) => {
          if (snapshot.exists()) {
            const data = snapshot.data();
            const dbRole = data.role as UserRole;
            setRole(VALID_ROLES.includes(dbRole) ? dbRole : 'Pending');
            setLoading(false);

            if (!profileChecked) {
              profileChecked = true;
              const nextEmail = currentUser.email || data.email || '';
              const nextDisplayName =
                currentUser.displayName || data.displayName || 'Staff Member';
              const profileChanged =
                nextEmail !== (data.email || '') ||
                nextDisplayName !== (data.displayName || '');

              const stampKey = `ep_last_login_stamp_${currentUser.uid}`;
              let needsLoginStamp = false;
              try {
                const prevTs = Number(localStorage.getItem(stampKey) || '0');
                needsLoginStamp = !prevTs || Date.now() - prevTs >= LOGIN_STAMP_INTERVAL_MS;
              } catch {
                needsLoginStamp = false;
              }

              if (profileChanged || needsLoginStamp) {
                try {
                  localStorage.setItem(stampKey, String(Date.now()));
                } catch {
                  // ignore
                }
                void updateDoc(userRef, {
                  email: nextEmail,
                  displayName: nextDisplayName,
                  lastLoginAt: serverTimestamp(),
                }).catch((err) => {
                  console.error('Error updating user profile:', err);
                });
              }
            }
          } else {
            setRole('Pending');
            setLoading(false);

            if (!profileChecked) {
              profileChecked = true;
              const stampKey = `ep_last_login_stamp_${currentUser.uid}`;
              try {
                localStorage.setItem(stampKey, String(Date.now()));
              } catch {
                // ignore
              }
              void setDoc(userRef, {
                uid: currentUser.uid,
                email: currentUser.email || '',
                displayName: currentUser.displayName || currentUser.email || 'Staff Member',
                role: 'Pending',
                createdAt: serverTimestamp(),
                lastLoginAt: serverTimestamp(),
              }).catch((err) => {
                console.error('Error creating user profile:', err);
              });
            }
          }
        },
        (err) => {
          console.error('Error listening to user role:', err);
          setRole('Pending');
          setLoading(false);
        }
      );
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeProfile) unsubscribeProfile();
    };
  }, []);

  const loginWithGoogle = async () => {
    if (signingIn) return;
    setError(null);
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err: any) {
      console.error('Google Sign-In Error:', err);
      setError(formatAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const loginWithEmail = async (email: string, password: string) => {
    if (signingIn) return;
    setError(null);
    setSigningIn(true);
    try {
      await signInWithEmail(email, password);
    } catch (err: any) {
      console.error('Email Sign-In Error:', err);
      setError(formatAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const registerAccount = async (
    displayName: string,
    email: string,
    password: string
  ) => {
    if (signingIn) return;
    setError(null);
    setSigningIn(true);
    try {
      const cred = await registerWithEmail(displayName, email, password);
      if (db && cred.user) {
        const cleanName = displayName.trim() || email.trim();
        await setDoc(
          doc(db, 'users', cred.user.uid),
          {
            uid: cred.user.uid,
            email: cred.user.email || email.trim(),
            displayName: cleanName,
            role: 'Pending',
            createdAt: serverTimestamp(),
            lastLoginAt: serverTimestamp(),
          },
          { merge: true }
        );
      }
    } catch (err: any) {
      console.error('Registration Error:', err);
      setError(formatAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const sendPasswordReset = async (email: string): Promise<boolean> => {
    if (!email.trim()) {
      setError('Enter your email address above first, then tap "Forgot password?".');
      return false;
    }
    setError(null);
    try {
      await resetPasswordForEmail(email);
      return true;
    } catch (err: any) {
      console.error('Password Reset Error:', err);
      setError(formatAuthError(err));
      return false;
    }
  };

  const logout = async () => {
    setError(null);
    try {
      await logOut();
    } catch (err: any) {
      console.error('Logout Error:', err);
      setError(err?.message || 'Failed to sign out.');
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        role,
        loading,
        signingIn,
        loginWithGoogle,
        loginWithEmail,
        registerAccount,
        sendPasswordReset,
        logout,
        error,
        clearError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};