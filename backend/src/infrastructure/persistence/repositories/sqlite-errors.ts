/** SQLite error code of a TypeORM `QueryFailedError` (copied from the driver error), if any. */
export function sqliteErrorCode(error: unknown): string | undefined {
  const candidate = error as {
    code?: unknown;
    driverError?: { code?: unknown };
  } | null;
  const code = candidate?.code ?? candidate?.driverError?.code;
  return typeof code === 'string' ? code : undefined;
}

export const isUniqueViolation = (error: unknown): boolean => {
  const code = sqliteErrorCode(error);
  return (
    code === 'SQLITE_CONSTRAINT_PRIMARYKEY' ||
    code === 'SQLITE_CONSTRAINT_UNIQUE'
  );
};

export const isForeignKeyViolation = (error: unknown): boolean =>
  sqliteErrorCode(error) === 'SQLITE_CONSTRAINT_FOREIGNKEY';
