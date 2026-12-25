import { createHash, createHmac, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'crypto';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { NextRequest, NextResponse } from 'next/server';
import { getFirebaseInstance } from '@/lib/firebase';
import { ADMIN_ROLE_PHONE } from '@/lib/mockData';
import { UserProfile, UserRole } from '@/types';

const USERS_COLLECTION = 'users';
const PASSWORD_RESET_COLLECTION = 'password_reset_codes';
export const SESSION_COOKIE_NAME = 'cloud_order_session';
const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60; // 30 ngày
export const RESET_CODE_TTL_MS = 10 * 60 * 1000; // 10 phút
export const RESET_CODE_COOLDOWN_MS = 60 * 1000; // 60 giây
export const RESET_CODE_MAX_ATTEMPTS = 5;

export interface StoredUserRecord {
  phone: string;
  email?: string;
  name: string;
  role: UserRole;
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoredResetCodeRecord {
  email: string;
  phone: string;
  codeHash: string;
  salt: string;
  attempts: number;
  createdAt: string;
  expiresAt: string;
}

interface SessionPayload {
  phone: string;
  role: UserRole;
  iat: number;
  exp: number;
}

export function normalizePhone(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const digits = raw.replace(/[\s.\-()]/g, '').trim();
  if (digits.startsWith('+84')) {
    return `0${digits.slice(3)}`;
  }
  if (digits.startsWith('84') && digits.length >= 10 && digits.length <= 11) {
    return `0${digits.slice(2)}`;
  }
  return digits;
}

export function isValidPhone(phone: string): boolean {
  return /^0\d{8,10}$/.test(phone);
}

export function normalizeEmail(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

export function resolveRoleForPhone(phone: string): UserRole {
  return phone === ADMIN_ROLE_PHONE ? 'admin' : 'user';
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function generateOtpCode(): string {
  return String(randomInt(100000, 1000000));
}

export function hashOtpCode(code: string, salt: string): string {
  return createHmac('sha256', salt).update(code.trim()).digest('hex');
}

export function verifyOtpCode(code: string, salt: string, expectedHash: string): boolean {
  try {
    const given = Buffer.from(hashOtpCode(code, salt), 'hex');
    const expected = Buffer.from(expectedHash, 'hex');
    if (given.length !== expected.length) return false;
    return timingSafeEqual(given, expected);
  } catch {
    return false;
  }
}

function getSessionSecret(): string {
  const raw =
    process.env.AUTH_SECRET ||
    process.env.BANK_WEBHOOK_SECRET ||
    process.env.VAPID_PRIVATE_KEY ||
    process.env.NEXT_PUBLIC_FIREBASE_API_KEY ||
    'cloud-order-dev-session-secret';
  return createHash('sha256').update(`cloud-order-auth:${raw}`).digest('hex');
}

export function createSessionToken(phone: string, role: UserRole): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    phone,
    role,
    iat: nowSec,
    exp: nowSec + SESSION_MAX_AGE_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', getSessionSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  try {
    const expectedSig = createHmac('sha256', getSessionSecret())
      .update(encoded)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }

    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (
      !parsed ||
      typeof parsed.phone !== 'string' ||
      (parsed.role !== 'admin' && parsed.role !== 'user') ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    if (parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function setSessionCookie(res: NextResponse, phone: string, role: UserRole): void {
  const token = createSessionToken(phone, role);
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
}

export function toPublicUserProfile(record: StoredUserRecord): UserProfile {
  return {
    phone: record.phone,
    email: record.email || undefined,
    role: record.role,
    name: record.name || undefined,
    loginAt: new Date().toISOString(),
  };
}

function getFirestoreOrThrow() {
  const { db } = getFirebaseInstance();
  if (!db) {
    throw new Error('Firebase chưa được cấu hình');
  }
  return db;
}

export async function getUserByPhone(phone: string): Promise<StoredUserRecord | null> {
  const db = getFirestoreOrThrow();
  const snap = await getDoc(doc(db, USERS_COLLECTION, phone));
  if (!snap.exists()) return null;
  const data = snap.data() as StoredUserRecord;
  const normalizedRole: UserRole =
    data.phone === ADMIN_ROLE_PHONE ? 'admin' : data.role === 'admin' ? 'admin' : 'user';
  return {
    ...data,
    phone: data.phone || snap.id,
    role: normalizedRole,
  };
}

export async function getUserByEmail(email: string): Promise<StoredUserRecord | null> {
  const db = getFirestoreOrThrow();
  const normalized = normalizeEmail(email);
  const q = query(collection(db, USERS_COLLECTION), where('email', '==', normalized), limit(1));
  const snap = await getDocs(q);
  if (snap.empty) return null;
  const first = snap.docs[0];
  const data = first.data() as StoredUserRecord;
  const normalizedRole: UserRole =
    data.phone === ADMIN_ROLE_PHONE ? 'admin' : data.role === 'admin' ? 'admin' : 'user';
  return {
    ...data,
    phone: data.phone || first.id,
    role: normalizedRole,
  };
}

export async function createUserRecord(input: {
  phone: string;
  name: string;
  password: string;
}): Promise<StoredUserRecord> {
  const db = getFirestoreOrThrow();
  const now = new Date().toISOString();
  const role = resolveRoleForPhone(input.phone);
  const record: StoredUserRecord = {
    phone: input.phone,
    name: input.name,
    role,
    passwordHash: hashPassword(input.password),
    createdAt: now,
    updatedAt: now,
  };
  await setDoc(doc(db, USERS_COLLECTION, input.phone), record);
  return record;
}

export async function updateUserPassword(
  phone: string,
  newPassword: string,
  verifiedEmail?: string,
): Promise<void> {
  const db = getFirestoreOrThrow();
  const updates: Record<string, string> = {
    passwordHash: hashPassword(newPassword),
    updatedAt: new Date().toISOString(),
  };
  if (verifiedEmail) {
    updates.email = normalizeEmail(verifiedEmail);
  }
  await updateDoc(doc(db, USERS_COLLECTION, phone), updates);
}

function resetDocIdFromPhone(phone: string): string {
  return createHash('sha256').update(normalizePhone(phone)).digest('hex').slice(0, 32);
}

export async function getPasswordResetCode(phone: string): Promise<StoredResetCodeRecord | null> {
  const db = getFirestoreOrThrow();
  const snap = await getDoc(doc(db, PASSWORD_RESET_COLLECTION, resetDocIdFromPhone(phone)));
  if (!snap.exists()) return null;
  return snap.data() as StoredResetCodeRecord;
}

export async function savePasswordResetCode(input: {
  email: string;
  phone: string;
  code: string;
}): Promise<StoredResetCodeRecord> {
  const db = getFirestoreOrThrow();
  const salt = randomBytes(16).toString('hex');
  const now = Date.now();
  const record: StoredResetCodeRecord = {
    email: normalizeEmail(input.email),
    phone: normalizePhone(input.phone),
    codeHash: hashOtpCode(input.code, salt),
    salt,
    attempts: 0,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + RESET_CODE_TTL_MS).toISOString(),
  };
  await setDoc(doc(db, PASSWORD_RESET_COLLECTION, resetDocIdFromPhone(input.phone)), record);
  return record;
}

export async function incrementResetCodeAttempts(phone: string, nextAttempts: number): Promise<void> {
  const db = getFirestoreOrThrow();
  await updateDoc(doc(db, PASSWORD_RESET_COLLECTION, resetDocIdFromPhone(phone)), {
    attempts: nextAttempts,
  });
}

export async function deletePasswordResetCode(phone: string): Promise<void> {
  const db = getFirestoreOrThrow();
  await deleteDoc(doc(db, PASSWORD_RESET_COLLECTION, resetDocIdFromPhone(phone)));
}

export async function getAuthenticatedUser(req: NextRequest): Promise<StoredUserRecord | null> {
  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const payload = verifySessionToken(token);
  if (!payload) return null;
  try {
    return await getUserByPhone(payload.phone);
  } catch {
    return null;
  }
}
