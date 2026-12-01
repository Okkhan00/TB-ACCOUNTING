import type { Permission, Role } from "@tabeer/core";

export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  BOOTSTRAP_SECRET?: string;
  RESEND_API_KEY?: string;
  MAIL_FROM?: string;
  APP_URL: string;
}

export interface AuthUser {
  id: number;
  email: string;
  fullName: string;
  role: Role;
  permissions: readonly Permission[];
}

export type AppEnv = { Bindings: Env; Variables: { user: AuthUser; ip: string } };
