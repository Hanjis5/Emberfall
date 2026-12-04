// The shared app code reads import.meta.env (Vite). In the Worker it is replaced at bundle time (see [define] in wrangler.toml).
interface ImportMeta { readonly env: { VITE_API_BASE?: string; VITE_FILES_BASE?: string; VITE_ONLINE?: string; VITE_ENABLE_ADMIN?: string; VITE_TEST_BUILD?: string; VITE_GOOGLE_CLIENT_ID?: string; VITE_BILLING_MODE?: string; DEV: boolean; BASE_URL?: string } }
