import type { CapacitorConfig } from '@capacitor/cli';

// Local-first build: the web bundle in dist/ is shipped inside the APK. No remote server.url is set.
const config: CapacitorConfig = {
  appId: 'com.hemiller.emberfall',
  appName: 'Emberfall Chronicles',
  webDir: 'dist',
  backgroundColor: '#0b0a14',
  android: {
    allowMixedContent: false,
  },
  plugins: {
    SplashScreen: { launchShowDuration: 0, backgroundColor: '#0b0a14', showSpinner: false },
    StatusBar: { overlaysWebView: true, style: 'DARK', backgroundColor: '#0b0a14' },
  },
};

export default config;
