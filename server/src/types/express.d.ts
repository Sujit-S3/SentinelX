import type { AuthenticatedUser } from './auth';

declare global {
  namespace Express {
    interface Request {
      /** Set by requireAuth after verifying the access token. Never trust
       *  role/identity from anywhere else (body, query, headers). */
      user?: AuthenticatedUser;
    }
  }
}

export {};
