/** The signed-in dashboard user, as every request sees it (never includes the hash). */
export interface StaffUser {
  id: string;
  email: string;
  name: string;
  isPlatformAdmin: boolean;
}

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: StaffUser;
    refreshTokens: false;
  }
}
