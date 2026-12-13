import pg from 'pg';

// numeric → string (sense pèrdua de precisió), date → 'AAAA-MM-DD'
pg.types.setTypeParser(1700, (v) => v);
pg.types.setTypeParser(1082, (v) => v);

export type Tx = pg.PoolClient;

/**
 * Accés a Postgres. Dos modes:
 *  - asUser: rol authenticated amb el sub del JWT, de manera que s'apliquen les polítiques RLS
 *    (defensa en profunditat: encara que l'API tingués un error de permisos, la BD el bloqueja).
 *  - asService: rol service_role, només per a operacions amb efecte legal (emissió, anul·lació,
 *    registres) després d'haver comprovat el rol de l'usuari a l'aplicació.
 */
export class Db {
  constructor(public pool: pg.Pool) {}

  static fromUrl(url: string, max = 10): Db {
    return new Db(new pg.Pool({ connectionString: url, max }));
  }

  private async tx<T>(setup: [string, unknown[]][], fn: (tx: Tx) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      for (const [sql, params] of setup) await client.query(sql, params);
      const r = await fn(client);
      await client.query('commit');
      return r;
    } catch (err) {
      await client.query('rollback').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }

  asUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.tx([
      ["select set_config('request.jwt.claim.sub', $1, true)", [userId]],
      ['set local role authenticated', []],
    ], fn);
  }

  asService<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.tx([['set local role service_role', []]], fn);
  }

  end(): Promise<void> {
    return this.pool.end();
  }
}
