import type { CapacitorConfig } from '@capacitor/cli';

const isDevBuild = process.env.CAP_ENV === 'dev';

const config: CapacitorConfig = {
  appId: 'io.vscmobile.ahp',
  appName: 'VSC Mobile AHP',
  webDir: 'dist',
  server: {
    // Debug loopback builds use http so ws://127.0.0.1 (adb reverse) and private LAN ws:// are not blocked as mixed content.
    // Release builds default to https with cleartext disabled and must connect over wss://.
    androidScheme: isDevBuild ? 'http' : 'https',
    cleartext: isDevBuild
  },
  android: {
    minWebViewVersion: 77
  }
};

export default config;
