import pino, { type DestinationStream, type Logger, type LoggerOptions } from "pino";

export const CHANNEL_API_SENSITIVE_LOG_KEYS = [
  "signature",
  "requestSignature",
  "delegationSignature",
  "payerSignature",
  "usdcAuthorization",
  "eip3009",
  "x402",
  "authBundle",
  "delegation",
  "raw_body",
  "x-payment",
  "x-payment-signature",
  "payment",
  "payment-authorization",
  "payment-signature",
  "payment-payload",
  "authorization",
  "Authorization",
] as const;

const sensitiveLogKeySet = new Set<string>(CHANNEL_API_SENSITIVE_LOG_KEYS);

function sanitizeLogArgument(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => sanitizeLogArgument(entry));
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => !sensitiveLogKeySet.has(key))
        .map(([key, entryValue]) => [key, sanitizeLogArgument(entryValue)]),
    );
  }

  return value;
}

interface CreateChannelApiLoggerOptions {
  level?: string;
  destination?: DestinationStream;
}

export function createChannelApiLogger(options: CreateChannelApiLoggerOptions = {}): Logger {
  const loggerOptions: LoggerOptions = {
    level: options.level || process.env.LOG_LEVEL || "info",
    hooks: {
      logMethod(inputArgs, method) {
        method.apply(this, inputArgs.map((argument) => sanitizeLogArgument(argument)) as Parameters<typeof method>);
      },
    },
    transport:
      !options.destination && process.env.NODE_ENV === "development"
        ? {
            target: "pino-pretty",
            options: {
              colorize: true,
              translateTime: "HH:MM:ss",
              ignore: "pid,hostname",
            },
          }
        : undefined,
    formatters: {
      level: (label) => ({ level: label }),
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  };

  return pino(loggerOptions, options.destination);
}

const rootLogger = createChannelApiLogger();

export function getChannelApiLogger(): Logger {
  return rootLogger;
}

export function getChannelApiComponentLogger(component: string): Logger {
  return rootLogger.child({ component });
}
