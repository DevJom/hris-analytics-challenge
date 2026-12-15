import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../db.js';
import jwt from 'jsonwebtoken';

export type Role = 'employee' | 'team_lead' | 'hr' | 'admin';

export interface SessionUser {
  userId: number;
  employeeId: number;
  role: Role;
}

const JWT_SECRET = process.env.JWT_SECRET || 'kalinaw-hris-secret';
const TOKEN_TTL = '8h';

export function signToken(user: SessionUser): string {
  return jwt.sign({ employeeId: user.employeeId, role: user.role }, JWT_SECRET, {
    subject: String(user.userId),
    expiresIn: TOKEN_TTL,
  });
}

export function verifyToken(token: string): SessionUser {
  const payload = jwt.verify(token, JWT_SECRET) as jwt.JwtPayload;
  return { userId: Number(payload.sub), employeeId: payload.employeeId, role: payload.role };
}

/** Rejects the request unless it has a valid `Authorization: Bearer <token>` header. */
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    res.status(401).json({ error: 'Sign in first.' });
    return;
  }
  let session: SessionUser;
  try {
    session = verifyToken(token);
  } catch {
    res.status(401).json({ error: 'Your session has expired. Sign in again.' });
    return;
  }
  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: { employeeId: true, isActive: true, role: true },
  });
  if (!user?.isActive || user.employeeId !== session.employeeId) {
    res.status(401).json({ error: 'Sign in again.' });
    return;
  }
  res.locals.user = { ...session, role: user.role };
  next();
}

export function currentUser(res: Response): SessionUser {
  return res.locals.user as SessionUser;
}
