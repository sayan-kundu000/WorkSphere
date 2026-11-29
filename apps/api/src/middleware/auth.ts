import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { query } from '../db/client.js';
import { ForbiddenError, UnauthorizedError } from '../utils/errors.js';

export type OrgRole = 'platform_admin' | 'org_owner' | 'project_manager' | 'team_member' | 'auditor';

export interface AuthContext {
  userId: string;
  email: string;
  fullName: string;
  isPlatformAdmin: boolean;
  organizationId: string;
  role: OrgRole;
}

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      auth?: AuthContext;
    }
  }
}

interface JwtPayload {
  sub: string;
  email: string;
  fullName: string;
  orgId: string;
  role: OrgRole;
  isPlatformAdmin: boolean;
}

export function signAccessToken(payload: JwtPayload): string {
  return jwt.sign(payload, env.jwtAccessSecret, { expiresIn: env.accessTokenTtlSeconds });
}

export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    const tokenFromQuery = typeof req.query.access_token === 'string' ? req.query.access_token : undefined;
    const rawToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : tokenFromQuery;

    if (!rawToken) {
      throw new UnauthorizedError('Missing Bearer access token');
    }

    const decoded = jwt.verify(rawToken, env.jwtAccessSecret) as JwtPayload;
    const requestedOrgId = (req.headers['x-organization-id'] as string) || decoded.orgId;

    // Server-side verification of active membership in the requested tenant
    const membershipRes = await query<{ role: OrgRole; status: string }>(
      `SELECT role, status FROM memberships WHERE user_id = $1 AND organization_id = $2`,
      [decoded.sub, requestedOrgId],
    );

    if (membershipRes.rowCount === 0 && !decoded.isPlatformAdmin) {
      throw new ForbiddenError('Cross-tenant access denied: user is not a member of this organization');
    }

    const membership = membershipRes.rows[0];
    if (membership && membership.status !== 'active') {
      throw new ForbiddenError('Membership is suspended in this organization');
    }

    req.auth = {
      userId: decoded.sub,
      email: decoded.email,
      fullName: decoded.fullName,
      isPlatformAdmin: decoded.isPlatformAdmin,
      organizationId: requestedOrgId,
      role: membership?.role ?? (decoded.isPlatformAdmin ? 'platform_admin' : decoded.role),
    };
    next();
  } catch (err) {
    if (err instanceof ForbiddenError || err instanceof UnauthorizedError) {
      next(err);
      return;
    }
    next(new UnauthorizedError('Invalid or expired access token'));
  }
}

export function requireRole(...allowedRoles: OrgRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new UnauthorizedError());
      return;
    }
    if (req.auth.isPlatformAdmin || allowedRoles.includes(req.auth.role)) {
      next();
      return;
    }
    next(
      new ForbiddenError(
        `Role '${req.auth.role}' cannot perform this action. Required: ${allowedRoles.join(', ')}`,
      ),
    );
  };
}
