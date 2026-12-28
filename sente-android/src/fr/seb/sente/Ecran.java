package fr.seb.sente;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Insets;
import android.location.*;
import android.media.*;
import android.net.Uri;
import android.os.*;
import android.provider.*;
import android.speech.tts.*;
import android.util.Log;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.json.JSONObject;

/** Affiche Sente (embarquée dans l'appli) et lui prête le GPS, la voix, les notifications et les fichiers du téléphone. */
public class Ecran extends Activity implements LocationListener {
    static final String CANAL_VEILLE = "veille", CANAL_VIRAGES = "virages", HOTE = "appassets.androidplatform.net";
    private static final int DEM_GPS = 1, DEM_NOTIF = 2, DEM_FICHIER = 3;
    private WebView web;
    private LocationManager lieux;
    private boolean ecoute, guide, visible, pret, voixOk, demandeFaite;
    private long dernierGps;
    private TextToSpeech voix;
    private AudioManager audio;
    private AudioFocusRequest focus;
    private ValueCallback<Uri[]> choix;
    private String gpxNom, gpxTexte;

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        lieux = (LocationManager) getSystemService(LOCATION_SERVICE);
        audio = (AudioManager) getSystemService(AUDIO_SERVICE);
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel(CANAL_VEILLE, "Sortie en cours", NotificationManager.IMPORTANCE_LOW));
        NotificationChannel v = new NotificationChannel(CANAL_VIRAGES, "Virages (téléphone et montre)", NotificationManager.IMPORTANCE_HIGH);
        v.setSound(null, null); v.enableVibration(true); v.setVibrationPattern(new long[]{0, 120}); nm.createNotificationChannel(v);

        FrameLayout cadre = new FrameLayout(this); cadre.setBackgroundColor(0xff232f2b);
        web = new WebView(this); cadre.addView(web, new FrameLayout.LayoutParams(-1, -1)); setContentView(cadre);
        if (Build.VERSION.SDK_INT >= 30) cadre.setOnApplyWindowInsetsListener((vue, in) -> {
            Insets m = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            vue.setPadding(m.left, m.top, m.right, m.bottom); return WindowInsets.CONSUMED;
        });
        WebSettings s = web.getSettings(); s.setJavaScriptEnabled(true); s.setDomStorageEnabled(true); s.setAllowFileAccess(false); s.setAllowContentAccess(false); s.setTextZoom(100);
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        web.addJavascriptInterface(new Pont(), "SenteNatif");
        web.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest r) { return embarque(r.getUrl()); }
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest r) {
                if (HOTE.equals(r.getUrl().getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (ActivityNotFoundException e) { }
                return true;
            }
            @Override public boolean onRenderProcessGone(WebView w, RenderProcessGoneDetail d) { recreate(); return true; }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView w, ValueCallback<Uri[]> cb, FileChooserParams p) {
                if (choix != null) choix.onReceiveValue(null); choix = cb;
                try { startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), DEM_FICHIER); } catch (ActivityNotFoundException e) { choix = null; return false; }
                return true;
            }
            @Override public boolean onConsoleMessage(ConsoleMessage m) { Log.i("Sente", m.messageLevel() + " " + m.message() + " @" + m.lineNumber()); return true; }
        });
        ServiceWorkerController.getInstance().setServiceWorkerClient(new ServiceWorkerClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest r) { return embarque(r.getUrl()); }
        });
        voix = new TextToSpeech(this, etat -> {
            if (etat != TextToSpeech.SUCCESS || voix == null) return;
            voixOk = voix.setLanguage(Locale.FRANCE) >= TextToSpeech.LANG_AVAILABLE;
            voix.setAudioAttributes(attributs());
        });
        voix.setOnUtteranceProgressListener(new UtteranceProgressListener() {
            @Override public void onStart(String id) { }
            @Override public void onDone(String id) { if (focus != null) audio.abandonAudioFocusRequest(focus); }
            @Override public void onError(String id) { onDone(id); }
        });
        focus = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK).setAudioAttributes(attributs()).build();
        lireIntent(getIntent());
        web.loadUrl("https://" + HOTE + "/index.html");
    }

    private static AudioAttributes attributs() { return new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANCE_NAVIGATION_GUIDANCE).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build(); }

    /** Les fichiers de l'appli viennent de l'APK, le reste (cartes, itinéraires) d'Internet. */
    private WebResourceResponse embarque(Uri u) {
        if (!HOTE.equals(u.getHost())) return null;
        String c = u.getPath() == null || u.getPath().equals("/") ? "index.html" : u.getPath().substring(1);
        String t = c.endsWith(".html") ? "text/html" : c.endsWith(".js") ? "text/javascript" : c.endsWith(".css") ? "text/css" : c.endsWith(".png") ? "image/png" : c.endsWith(".woff2") ? "font/woff2" : "application/json";
        try { return new WebResourceResponse(t, t.startsWith("text") ? "utf-8" : null, getAssets().open("sente/" + c)); }
        catch (IOException e) { return new WebResourceResponse("text/plain", "utf-8", 404, "Absent", new HashMap<>(), new ByteArrayInputStream(new byte[0])); }
    }

    private void js(String code) { if (web != null) web.evaluateJavascript(code, null); }

    /* ---- Position ---- */
    private boolean permis() { return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED; }

    private void ecouter() {
        if (!permis()) {
            if (demandeFaite) js("natifErreur('La position est refusée. Autorise la position exacte dans les réglages Android de Sente, ou choisis un départ sur la carte.')");
            else { demandeFaite = true; requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, DEM_GPS); }
            return;
        }
        if (!lieux.isLocationEnabled()) js("natifErreur('La localisation du téléphone est coupée.')");
        if (ecoute) return;
        try {
            for (String f : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER}) if (lieux.getAllProviders().contains(f)) { lieux.requestLocationUpdates(f, 1000, 0, this, Looper.getMainLooper()); ecoute = true; }
        } catch (SecurityException e) { ecoute = false; }
    }
    private void taire() { lieux.removeUpdates(this); ecoute = false; }

    @Override public void onLocationChanged(Location l) {
        boolean gps = LocationManager.GPS_PROVIDER.equals(l.getProvider()); long t = SystemClock.elapsedRealtime();
        if (gps) dernierGps = t; else if (dernierGps > 0 && t - dernierGps < 15000) return;   // le réseau ne sert qu'en attendant le GPS
        js(String.format(Locale.US, "window.natifPos&&natifPos(%.7f,%.7f,%.1f,%s,%s,%s,%d)", l.getLongitude(), l.getLatitude(), l.hasAccuracy() ? l.getAccuracy() : 50f,
            l.hasSpeed() ? String.format(Locale.US, "%.2f", l.getSpeed()) : "null", l.hasBearing() && l.getSpeed() > .5 ? String.format(Locale.US, "%.1f", l.getBearing()) : "null",
            l.hasAltitude() ? String.format(Locale.US, "%.1f", l.getAltitude()) : "null", l.getTime()));
    }
    @Override public void onProviderEnabled(String f) { }
    @Override public void onProviderDisabled(String f) { }
    @Override public void onStatusChanged(String f, int e, Bundle b) { }

    @Override public void onRequestPermissionsResult(int d, String[] p, int[] r) {
        if (d != DEM_GPS) return;
        ecouter();
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, DEM_NOTIF);
    }

    @Override protected void onResume() { super.onResume(); visible = true; if (pret && permis()) ecouter(); }
    @Override protected void onPause() { visible = false; if (!guide) taire(); super.onPause(); }
    @Override protected void onDestroy() {
        taire(); stopService(new Intent(this, Veille.class));
        if (voix != null) { voix.shutdown(); voix = null; }
        if (web != null) { ((ViewGroup) web.getParent()).removeView(web); web.destroy(); web = null; }
        super.onDestroy();
    }
    @Override public void onBackPressed() { web.evaluateJavascript("natifRetour()", x -> { if (!"true".equals(x)) moveTaskToBack(true); }); }

    /* ---- Fichiers ---- */
    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); lireIntent(i); donnerGpx(); }
    @Override protected void onActivityResult(int d, int r, Intent i) {
        if (d == DEM_FICHIER && choix != null) { choix.onReceiveValue(r == RESULT_OK && i != null && i.getData() != null ? new Uri[]{i.getData()} : null); choix = null; }
    }
    private void lireIntent(Intent i) {
        if (i == null || !Intent.ACTION_VIEW.equals(i.getAction()) || i.getData() == null) return;
        Uri u = i.getData(); gpxNom = "Tracé reçu";
        try (Cursor c = getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) { if (c != null && c.moveToFirst() && c.getString(0) != null) gpxNom = c.getString(0); } catch (RuntimeException e) { }
        try (InputStream f = getContentResolver().openInputStream(u)) {
            ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] t = new byte[16384]; int n;
            while ((n = f.read(t)) > 0 && o.size() < 20_000_000) o.write(t, 0, n);
            gpxTexte = new String(o.toByteArray(), StandardCharsets.UTF_8);
        } catch (Exception e) { Toast.makeText(this, "Fichier illisible", Toast.LENGTH_LONG).show(); }
    }
    private void donnerGpx() { if (pret && gpxTexte != null) { js("natifGpx(" + JSONObject.quote(gpxTexte) + "," + JSONObject.quote(gpxNom) + ")"); gpxTexte = null; } }

    /** Ce que la page peut demander au téléphone. */
    private class Pont {
        @JavascriptInterface public void pret() { runOnUiThread(() -> { pret = true; donnerGpx(); }); }
        @JavascriptInterface public void gps() { runOnUiThread(Ecran.this::ecouter); }
        @JavascriptInterface public void guide(boolean oui, boolean allume, String titre) {
            runOnUiThread(() -> {
                guide = oui; Intent i = new Intent(Ecran.this, Veille.class).putExtra("titre", titre);
                if (oui && permis()) { try { startForegroundService(i); } catch (RuntimeException e) { Log.w("Sente", e); } } else stopService(i);
                if (oui && allume) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                if (!oui) { getSystemService(NotificationManager.class).cancel(2); if (!visible) taire(); }
            });
        }
        @JavascriptInterface public void dis(String x) { runOnUiThread(() -> { if (voix != null && voixOk) { audio.requestAudioFocus(focus); voix.speak(x, TextToSpeech.QUEUE_FLUSH, null, "sente"); } }); }
        @JavascriptInterface public void tais() { runOnUiThread(() -> { if (voix != null) voix.stop(); audio.abandonAudioFocusRequest(focus); }); }
        @JavascriptInterface public void vibre(int ms) { ((Vibrator) getSystemService(VIBRATOR_SERVICE)).vibrate(VibrationEffect.createOneShot(Math.max(1, Math.min(1000, ms)), VibrationEffect.DEFAULT_AMPLITUDE)); }
        @JavascriptInterface public void avis(String titre, String texte) {
            PendingIntent ouvrir = PendingIntent.getActivity(Ecran.this, 0, new Intent(Ecran.this, Ecran.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            getSystemService(NotificationManager.class).notify(2, new Notification.Builder(Ecran.this, CANAL_VIRAGES).setSmallIcon(R.drawable.fleche).setContentTitle(titre).setContentText(texte)
                .setCategory(Notification.CATEGORY_NAVIGATION).setVisibility(Notification.VISIBILITY_PUBLIC).setContentIntent(ouvrir).setAutoCancel(true).setTimeoutAfter(30000).build());
        }
        @JavascriptInterface public void partage(String texte) { envoyer(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, texte), "Partager le tracé"); }
        @JavascriptInterface public void fichier(String nom, String texte) {
            try {
                ContentValues v = new ContentValues(); v.put(MediaStore.Downloads.DISPLAY_NAME, nom); v.put(MediaStore.Downloads.MIME_TYPE, "application/gpx+xml");
                Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                try (OutputStream o = getContentResolver().openOutputStream(u)) { o.write(texte.getBytes(StandardCharsets.UTF_8)); }
                runOnUiThread(() -> Toast.makeText(Ecran.this, "GPX enregistré dans Téléchargements", Toast.LENGTH_LONG).show());
                Intent i = new Intent(Intent.ACTION_SEND).setType("application/gpx+xml").putExtra(Intent.EXTRA_STREAM, u).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION); i.setClipData(ClipData.newRawUri(nom, u));
                envoyer(i, "Envoyer le GPX vers");
            } catch (Exception e) { Log.w("Sente", e); runOnUiThread(() -> Toast.makeText(Ecran.this, "Enregistrement impossible", Toast.LENGTH_LONG).show()); }
        }
        private void envoyer(Intent i, String titre) { runOnUiThread(() -> startActivity(Intent.createChooser(i, titre))); }
    }
}
