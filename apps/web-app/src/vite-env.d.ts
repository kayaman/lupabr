/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/react" />

declare module '*.svg' {
  const url: string;
  export default url;
}

declare module '*.css';

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_COGNITO_USER_POOL_ID?: string;
  readonly VITE_COGNITO_CLIENT_ID?: string;
  readonly VITE_COGNITO_DOMAIN?: string;
  readonly VITE_AUTH_REDIRECT_SIGN_IN?: string;
  readonly VITE_AUTH_REDIRECT_SIGN_OUT?: string;
  readonly VITE_ADMIN_EMAILS?: string;
  readonly VITE_OPEN_ACCESS?: string;
  readonly VITE_GOOGLE_SIGNIN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
