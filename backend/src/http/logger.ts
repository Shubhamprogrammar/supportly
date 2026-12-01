/** A small named logger: `[time] LEVEL [name] message`. Debug lines only outside production. */
export interface Logger {
  log(message: string): void;
  warn(message: string): void;
  error(message: string): void;
  debug(message: string): void;
}

export function createLogger(name: string): Logger {
  const line = (level: string, message: string) => `${new Date().toISOString()} ${level} [${name}] ${message}`;
  return {
    log: (m) => console.log(line('INFO', m)),
    warn: (m) => console.warn(line('WARN', m)),
    error: (m) => console.error(line('ERROR', m)),
    debug: (m) => {
      if (process.env.NODE_ENV === 'development') console.debug(line('DEBUG', m));
    },
  };
}
