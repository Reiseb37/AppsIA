package fr.seb.sente;

import android.app.*;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.*;

/** Garde le GPS et le guidage en marche quand l'écran est éteint, avec une notification permanente. */
public class Veille extends Service {
    private PowerManager.WakeLock verrou;

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public int onStartCommand(Intent i, int drapeaux, int id) {
        String titre = i == null ? null : i.getStringExtra("titre");
        PendingIntent ouvrir = PendingIntent.getActivity(this, 0, new Intent(this, Ecran.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification n = new Notification.Builder(this, Ecran.CANAL_VEILLE).setSmallIcon(R.drawable.fleche).setContentTitle("Sortie en cours").setContentText(titre)
            .setContentIntent(ouvrir).setOngoing(true).setCategory(Notification.CATEGORY_SERVICE).build();
        try { startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION); } catch (RuntimeException e) { stopSelf(); return START_NOT_STICKY; }
        if (verrou == null) {
            verrou = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sente:sortie");
            verrou.acquire(16 * 3600 * 1000L);
        }
        return START_NOT_STICKY;
    }

    @Override public void onTaskRemoved(Intent i) { stopSelf(); }

    @Override public void onDestroy() { if (verrou != null && verrou.isHeld()) verrou.release(); verrou = null; super.onDestroy(); }
}
