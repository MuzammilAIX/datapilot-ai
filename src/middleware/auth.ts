import type { Request, Response, NextFunction } from 'express';
import { verifySessionToken } from '../lib/authCrypto.ts';
import { adminAuth } from '../lib/firebase-admin.ts';

export interface AuthenticatedPrincipal {
  uid: string;
  email?: string;
  name?: string;
  username?: string;
  phone?: string;
}

export interface AuthRequest extends Request {
  user?: AuthenticatedPrincipal;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Sign in required to access workspace records.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty authentication token.' });
    return;
  }

  const customSession = verifySessionToken(token);
  if (customSession) {
    req.user = {
      uid: customSession.uid,
      email: customSession.email,
      name: customSession.displayName,
      username: customSession.username,
      phone: customSession.phone,
    };
    next();
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = {
      uid: decoded.uid,
      email: decoded.email,
      name: decoded.name,
    };
    next();
  } catch (error) {
    console.error('Error verifying session token:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid or expired session token.' });
  }
};
