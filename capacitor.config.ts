import type { CapacitorConfig } from '@capacitor/cli';

const isDevBuild = process.env.CAP_ENV === 'dev';

const config: CapacitorConfig = {
  appId: 'io.vscmobile.ahp',
  appName: 'VSC Mobile AHP',
  webDir: 'dist',
  server: {
    // Debug loopback builds use http so ws://127.0.0.1 (adb reverse) is not blocked as mixed content.
    // Release builds default to https and must connect over wss://.
    androidScheme: isDevBuild ? 'http' : 'https',
    url: isDevBuild ? 'http://localhost:5173' : undefined,
    cleartext: true
  },
  android: {
    minWebViewVersion: 77
  }
};

export default config;
