import type { User as FirebaseUser } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db } from './firebase';
import { isSyntheticPhoneAuthEmail, normalizeCallingNumberDigits } from './formatters';

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const hashBuf = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function computePhoneAliasId(rawPhone: string): Promise<string> {
  const digits = normalizeCallingNumberDigits(rawPhone);
  if (!digits || digits.length < 7 || digits.length > 16) return '';
  const digest = await sha256Hex(`qismatdraw:alias:phone:${digits}`);
  return `ph_${digest}`;
}

export async function computeEmailAliasId(rawEmail: string): Promise<string> {
  const lowered = rawEmail.trim().toLowerCase();
  if (
    !lowered ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lowered) ||
    isSyntheticPhoneAuthEmail(lowered)
  ) {
    return '';
  }
  const digest = await sha256Hex(`qismatdraw:alias:email:${lowered}`);
  return `em_${digest}`;
}

/**
 * Seals the signed-in user's authoritative Firebase Auth login email against their
 * mobile number and email address via the server, then persists the zero-PII ciphertext
 * records to Firestore `/loginAliases/{aliasId}` so they can sign in with EITHER
 * their email OR mobile number across devices and sessions.
 */
export async function syncUserLoginAliases(
  fbUser: FirebaseUser | null,
  phone?: string,
  contactEmail?: string
): Promise<void> {
  if (!fbUser || !fbUser.email) return;

  const cleanPhone = (phone || '').trim().slice(0, 32);
  const cleanEmail = (contactEmail || '').trim().slice(0, 160);
  if (!cleanPhone && !cleanEmail) return;

  try {
    const idToken = await fbUser.getIdToken();
    const resp = await fetch('/api/auth/alias/seal', {
      method: 'POST',
      headers: {
        'X-Firebase-Auth': idToken,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        phone: cleanPhone,
        contactEmail: cleanEmail,
      }),
    });
    if (!resp.ok) return;
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      ownerUid?: string;
      aliases?: Array<{ id?: string; sealedAuthEmail?: string }>;
    };
    if (!data.ok || !Array.isArray(data.aliases) || data.aliases.length === 0) return;

    const ownerUid = fbUser.uid;
    await Promise.all(
      data.aliases.map(async (item) => {
        const aliasId = String(item.id || '').trim();
        const sealedAuthEmail = String(item.sealedAuthEmail || '').trim();
        if (!/^(ph|em)_[a-f0-9]{64}$/.test(aliasId) || sealedAuthEmail.length < 24) return;
        const ref = doc(db, 'loginAliases', aliasId);
        try {
          const existing = await getDoc(ref);
          if (existing.exists()) {
            const existingOwner = String(existing.data()?.ownerUid || '');
            if (existingOwner !== ownerUid) return;
            await updateDoc(ref, {
              sealedAuthEmail,
              updatedAt: serverTimestamp(),
            });
          } else {
            await setDoc(ref, {
              id: aliasId,
              ownerUid,
              sealedAuthEmail,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } catch {
          // Non-blocking: ignore contention or offline write errors
        }
      })
    );
  } catch {
    // Non-blocking background sync
  }
}

export interface AliasVerifyResult {
  ok: boolean;
  authEmail?: string;
  code?: string;
  error?: string;
}

/**
 * Looks up the zero-PII encrypted alias in Firestore `/loginAliases/{aliasId}` and asks
 * the server to verify the user's password against Firebase Auth before returning the
 * underlying Firebase Auth email to establish the browser session.
 */
export async function resolveLoginEmailWithPassword(params: {
  identifierType: 'email' | 'phone';
  identifier: string;
  password: string;
}): Promise<AliasVerifyResult> {
  const aliasId =
    params.identifierType === 'phone'
      ? await computePhoneAliasId(params.identifier)
      : await computeEmailAliasId(params.identifier);

  let sealedAuthEmail = '';
  if (aliasId) {
    try {
      const snap = await getDoc(doc(db, 'loginAliases', aliasId));
      if (snap.exists()) {
        sealedAuthEmail = String(snap.data()?.sealedAuthEmail || '').trim();
      }
    } catch {
      // Fall back to server mirror cache if Firestore read fails
    }
  }

  try {
    const resp = await fetch('/api/auth/alias/verify-login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        identifierType: params.identifierType,
        identifier: params.identifier,
        password: params.password,
        sealedAuthEmail: sealedAuthEmail || undefined,
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      authEmail?: string;
      code?: string;
      error?: string;
    };
    if (resp.ok && data.ok && data.authEmail) {
      return { ok: true, authEmail: data.authEmail };
    }
    return {
      ok: false,
      code: data.code,
      error: data.error,
    };
  } catch {
    return {
      ok: false,
      code: 'auth/network-request-failed',
      error: 'Unable to reach authentication server.',
    };
  }
}

export interface AliasResetDispatchResult {
  ok: boolean;
  handledByServer: boolean;
  code?: string;
  error?: string;
  senderAddress?: string;
}

/**
 * Resolves any sealed login alias for the given email on the server and dispatches
 * the Firebase password reset email securely without exposing PII or silently failing
 * on Calling-Number-only accounts.
 */
export async function dispatchPasswordResetEmailWithAlias(params: {
  email: string;
  continueUrl?: string;
}): Promise<AliasResetDispatchResult> {
  const cleanEmail = params.email.trim().toLowerCase();
  const aliasId = await computeEmailAliasId(cleanEmail);

  let sealedAuthEmail = '';
  if (aliasId) {
    try {
      const snap = await getDoc(doc(db, 'loginAliases', aliasId));
      if (snap.exists()) {
        sealedAuthEmail = String(snap.data()?.sealedAuthEmail || '').trim();
      }
    } catch {
      // Fall back to server mirror cache or direct email
    }
  }

  try {
    const resp = await fetch('/api/auth/password-reset/send', {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        email: cleanEmail,
        sealedAuthEmail: sealedAuthEmail || undefined,
        continueUrl: params.continueUrl || undefined,
        // Use the exact same client-side Firebase Auth sendPasswordResetEmail configuration
        // on both Android and iPhone unless an encrypted alias maps to another Firebase email.
        checkAliasOnly: true,
      }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      fallbackToClient?: boolean;
      code?: string;
      error?: string;
      senderAddress?: string;
    };
    if (resp.ok && data.ok) {
      return {
        ok: true,
        handledByServer: true,
        senderAddress: data.senderAddress,
      };
    }
    if (data.fallbackToClient || resp.status >= 500) {
      return {
        ok: false,
        handledByServer: false,
        code: data.code,
        error: data.error,
      };
    }
    const hardStopCodes = new Set([
      'auth/phone-only-account',
      'auth/too-many-requests',
      'auth/password-login-disabled',
      'auth/user-disabled',
      'auth/invalid-email',
    ]);
    if (data.code && hardStopCodes.has(data.code)) {
      return {
        ok: false,
        handledByServer: true,
        code: data.code,
        error: data.error || 'Could not send password reset email.',
      };
    }
    // Any other non-fatal status falls back to the unified Firebase client SDK flow
    return {
      ok: false,
      handledByServer: false,
      code: data.code,
      error: data.error,
    };
  } catch {
    return {
      ok: false,
      handledByServer: false,
      code: 'auth/network-request-failed',
      error: 'Unable to reach authentication server.',
    };
  }
}

