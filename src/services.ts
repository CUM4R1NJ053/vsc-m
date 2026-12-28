import { PushNotifications } from '@capacitor/push-notifications';

const Biometrics = {
    isAvailable: async () => ({ available: false }),
    verify: async (_opts: any) => ({ verified: true })
};

export const AppServices = {
    async requestNotificationPermissions() {
        let permStatus = await PushNotifications.checkPermissions();
        if (permStatus.receive === 'prompt') {
            permStatus = await PushNotifications.requestPermissions();
        }
        return permStatus.receive === 'granted';
    },

    async showNotification(title: string, body: string) {
        // Nota: La implementación real requiere registro de token en el servidor
        console.log('Push:', title, body);
    },

    async authenticateUser(): Promise<boolean> {
        try {
            const result = await Biometrics.isAvailable();
            if (result.available) {
                const auth = await Biometrics.verify({
                    reason: 'Autenticación requerida para acceder al host',
                });
                return auth.verified;
            }
            return true; // Si no hay biometría, permitir acceso o manejar política
        } catch (e) {
            console.error('Error de autenticación biométrica', e);
            return false;
        }
    },

    reviewDiff(plan: string, diff: string) {
        // Lógica para visualizar planes y diffs
        console.log('Revisando plan:', plan, 'con diff:', diff);
    }
};
