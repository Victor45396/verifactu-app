import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { HttpError } from './errors.js';

export interface AuthUser {
  id: string;
  email: string | null;
}

export interface TokenVerifier {
  verify(token: string): Promise<AuthUser>;
}

/** Verifica els JWT d'accés de Supabase Auth (HS256 amb secret o claus asimètriques amb JWKS). */
export function supabaseVerifier(opts: { secret?: string | undefined; jwksUrl?: string | undefined; audience: string; issuer?: string | undefined }): TokenVerifier {
  const key: Uint8Array | JWTVerifyGetKey = opts.jwksUrl
    ? createRemoteJWKSet(new URL(opts.jwksUrl))
    : new TextEncoder().encode(opts.secret);
  return {
    async verify(token) {
      try {
        const { payload } = await jwtVerify(token, key as never, {
          audience: opts.audience,
          ...(opts.issuer ? { issuer: opts.issuer } : {}),
          algorithms: opts.jwksUrl ? ['RS256', 'ES256'] : ['HS256'],
        });
        if (typeof payload.sub !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.sub)) throw new Error('sub');
        return { id: payload.sub, email: typeof payload.email === 'string' ? payload.email : null };
      } catch {
        throw new HttpError(401, 'unauthorized', 'Sessió no vàlida o caducada');
      }
    },
  };
}
