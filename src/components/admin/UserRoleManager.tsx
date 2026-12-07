import React, { useEffect, useMemo, useState } from 'react';
import { Users, Shield, CheckCircle2, Clock, QrCode } from 'lucide-react';
import {
  collection,
  onSnapshot,
  doc,
  updateDoc,
  query,
  orderBy,
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../../lib/firebase';
import { useAuth } from '../../context/AuthContext';
import { UserRole } from '../../types/inventory';
import { ShareAppQRModal } from '../common/ShareAppQRModal';

interface UserRecord {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
}

export const UserRoleManager: React.FC = () => {
  const { user: currentUser, role: currentRole } = useAuth();
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [savingUid, setSavingUid] = useState<string | null>(null);
  const [savedUid, setSavedUid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [qrOpen, setQrOpen] = useState(false);

  useEffect(() => {
    if (!isFirebaseConfigured || !db || currentRole !== 'Administrator') {
      return;
    }

    const q = query(collection(db, 'users'), orderBy('email', 'asc'));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const list: UserRecord[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          list.push({
            uid: docSnap.id,
            email: data.email || '',
            displayName: data.displayName || 'Staff Member',
            role: (data.role as UserRole) || 'Pending',
          });
        });
        setUsers(list);
      },
      (err) => {
        console.error('Failed to load users:', err);
        setError('Unable to load user list. Check Firestore permissions.');
      }
    );

    return () => unsubscribe();
  }, [currentRole]);

  const sortedUsers = useMemo(() => {
    return [...users].sort((a, b) => {
      if (a.role === 'Pending' && b.role !== 'Pending') return -1;
      if (a.role !== 'Pending' && b.role === 'Pending') return 1;
      return a.email.localeCompare(b.email);
    });
  }, [users]);

  const pendingCount = useMemo(
    () => users.filter((u) => u.role === 'Pending').length,
    [users]
  );

  if (currentRole !== 'Administrator') {
    return null;
  }

  const handleRoleChange = async (targetUid: string, newRole: UserRole) => {
    if (!db) return;
    setError(null);
    setSavingUid(targetUid);
    setSavedUid(null);

    try {
      await updateDoc(doc(db, 'users', targetUid), { role: newRole });
      setSavedUid(targetUid);
      setTimeout(() => setSavedUid(null), 2000);
    } catch (err: any) {
      console.error('Error updating role:', err);
      setError(err?.message || 'Failed to update role.');
    } finally {
      setSavingUid(null);
    }
  };

  return (
    <>
      <div className="bg-white rounded-2xl p-5 border border-gray-200/80 shadow-xs space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-[#0078D4]" />
              Staff Access Levels ({users.length})
              {pendingCount > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-amber-100 text-amber-800 border border-amber-300">
                  {pendingCount} Pending Approval
                </span>
              )}
            </h2>
            <p className="text-xs text-gray-500">
              New accounts start as Pending until approved. Manage Staff, Inventory Coordinator, and Administrator access across both apps.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setQrOpen(true)}
              className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#0078D4] border border-blue-200 text-xs font-bold flex items-center gap-1.5 transition"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>Share Login QR</span>
            </button>
            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200 flex items-center gap-1">
              <Shield className="w-3.5 h-3.5" /> Admin Only
            </span>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-[#DC2626]">
            {error}
          </div>
        )}

        <div className="divide-y divide-gray-100">
          {sortedUsers.map((u) => {
            const isSelf = u.uid === currentUser?.uid;
            const isPending = u.role === 'Pending';

            return (
              <div
                key={u.uid}
                className={`py-3 px-2 rounded-xl flex items-center justify-between gap-3 flex-wrap text-xs ${
                  isPending ? 'bg-amber-50/70 border border-amber-200/80 my-1' : ''
                }`}
              >
                <div className="min-w-0">
                  <div className="font-bold text-gray-900 flex items-center gap-1.5">
                    <span className="truncate">{u.displayName}</span>
                    {isPending && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                        <Clock className="w-3 h-3" /> Needs Approval
                      </span>
                    )}
                    {isSelf && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-[#0078D4]">
                        You
                      </span>
                    )}
                  </div>
                  <div className="text-gray-500 truncate">{u.email}</div>
                </div>

                <div className="flex items-center gap-2">
                  {savedUid === u.uid && (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  )}

                  {isPending && (
                    <button
                      type="button"
                      disabled={savingUid === u.uid}
                      onClick={() => handleRoleChange(u.uid, 'Staff')}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-2xs transition disabled:opacity-50"
                    >
                      Approve as Staff
                    </button>
                  )}

                  <select
                    value={u.role}
                    disabled={isSelf || savingUid === u.uid}
                    onChange={(e) =>
                      handleRoleChange(u.uid, e.target.value as UserRole)
                    }
                    className="px-3 py-1.5 bg-gray-50 border border-gray-200 rounded-xl text-xs font-bold text-gray-800 disabled:opacity-60"
                  >
                    <option value="Pending">Pending</option>
                    <option value="Staff">Staff</option>
                    <option value="Inventory Coordinator">Inventory Coordinator</option>
                    <option value="Administrator">Administrator</option>
                  </select>
                </div>
              </div>
            );
          })}

          {users.length === 0 && (
            <p className="text-xs text-gray-500 italic py-2">
              No registered staff profiles found yet.
            </p>
          )}
        </div>
      </div>

      <ShareAppQRModal isOpen={qrOpen} onClose={() => setQrOpen(false)} />
    </>
  );
};