package re.ngp.irc;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Insets;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;

/** Zeigt die Web-App des eigenen Dockers im Vollbild. Die Adresse wird einmal eingetragen und nur hier gespeichert. */
public class MainActivity extends Activity {
    private static final int PICK = 1;
    private WebView web;
    private SharedPreferences saved;
    private ValueCallback<Uri[]> waiting;
    private AlertDialog open;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        saved = getSharedPreferences("verbindung", MODE_PRIVATE);
        web = new WebView(this);
        web.setBackgroundColor(getColor(R.color.hintergrund));
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(getColor(R.color.hintergrund));
        frame.addView(web);
        setContentView(frame);
        if (Build.VERSION.SDK_INT >= 30) fullscreen(frame);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setTextZoom(100);
        s.setUserAgentString(s.getUserAgentString() + " NGpreAndroid");
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Files());

        if (address().isEmpty()) askAddress("");
        else web.loadUrl(address());
    }

    /** Ohne Status- und Navigationsleiste. Aussparung und Tastatur schieben den Inhalt zur Seite. */
    private void fullscreen(final View frame) {
        getWindow().setDecorFitsSystemWindows(false);
        frame.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener() {
            @Override
            public WindowInsets onApplyWindowInsets(View v, WindowInsets all) {
                Insets i = all.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            }
        });
        hideBars();
    }

    private void hideBars() {
        if (Build.VERSION.SDK_INT < 30) return;
        WindowInsetsController bars = getWindow().getDecorView().getWindowInsetsController();
        if (bars == null) return;
        bars.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        bars.hide(WindowInsets.Type.systemBars());
    }

    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) hideBars();
    }

    private String address() {
        return saved.getString("adresse", "");
    }

    /** "irc.example.org" oder "192.168.1.5:7698" wird zu https://.../ ; null, wenn es keine Adresse ist. */
    static String clean(String typed) {
        String text = typed.trim();
        if (text.toLowerCase().startsWith("https://")) text = text.substring(8);
        int end = text.indexOf('/');
        if (end >= 0) text = text.substring(0, end);
        return text.matches("(\\[[0-9A-Fa-f:.]+\\]|[\\p{L}\\p{N}._-]+)(:\\d{1,5})?") ? "https://" + text.toLowerCase() + "/" : null;
    }

    private void askAddress(String problem) {
        final EditText field = new EditText(this);
        field.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        field.setSingleLine(true);
        field.setHint("irc.example.org");
        field.setText(address().replace("https://", "").replace("/", ""));
        int pad = Math.round(20 * getResources().getDisplayMetrics().density);
        FrameLayout box = new FrameLayout(this);
        box.setPadding(pad, 0, pad, 0);
        box.addView(field);
        show(new AlertDialog.Builder(this).setTitle("Adresse deines Dockers")
            .setMessage(problem.isEmpty() ? "Der Name, unter dem die Web-App erreichbar ist. Port nur, wenn es nicht 443 ist." : problem)
            .setView(box).setCancelable(false)
            .setPositiveButton("Verbinden", new DialogInterface.OnClickListener() {
                @Override
                public void onClick(DialogInterface d, int which) {
                    String url = clean(field.getText().toString());
                    if (url == null) {
                        askAddress("Das ist keine gültige Adresse. Beispiel: irc.example.org oder 192.168.1.5:7698");
                        return;
                    }
                    saved.edit().putString("adresse", url).apply();
                    web.clearHistory();
                    web.loadUrl(url);
                }
            }));
    }

    private void failed(String why) {
        web.loadUrl("about:blank");
        show(new AlertDialog.Builder(this).setTitle("Keine Verbindung").setMessage(why).setCancelable(false)
            .setPositiveButton("Noch einmal", new DialogInterface.OnClickListener() {
                @Override
                public void onClick(DialogInterface d, int which) { web.loadUrl(address()); }
            })
            .setNegativeButton("Adresse ändern", new DialogInterface.OnClickListener() {
                @Override
                public void onClick(DialogInterface d, int which) { askAddress(""); }
            }));
    }

    private void show(AlertDialog.Builder next) {
        if (isFinishing()) return;
        if (open != null) open.dismiss();
        open = next.show();
    }

    private final class Pages extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri to = request.getUrl();
            Uri home = Uri.parse(address());
            if ("https".equals(to.getScheme()) && String.valueOf(home.getAuthority()).equalsIgnoreCase(to.getAuthority())) return false;
            if ("https".equals(to.getScheme()) || "http".equals(to.getScheme())) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, to).addCategory(Intent.CATEGORY_BROWSABLE));
                } catch (ActivityNotFoundException e) { /* kein Browser installiert */ }
            }
            return true;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) failed("Der Docker ist unter " + address() + " nicht erreichbar.\n(" + error.getDescription() + ")");
        }

        @Override
        public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            handler.cancel();
            failed("Diesem Zertifikat vertraut das Handy nicht. Nimm eine Domain mit gültigem Zertifikat oder installiere "
                + "das Zertifikat deines Dockers in den Android-Einstellungen.");
        }
    }

    private final class Files extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams params) {
            if (waiting != null) waiting.onReceiveValue(null);
            waiting = result;
            try {
                startActivityForResult(params.createIntent(), PICK);
            } catch (ActivityNotFoundException e) {
                waiting = null;
                return false;
            }
            return true;
        }
    }

    @Override
    protected void onActivityResult(int request, int code, Intent data) {
        if (request != PICK || waiting == null) return;
        waiting.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(code, data));
        waiting = null;
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("window.ngpreBack ? window.ngpreBack() : false", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String handled) {
                if (!"true".equals(handled)) leave();
            }
        });
    }

    private void leave() {
        show(new AlertDialog.Builder(this).setTitle("NGpre-IRC-Client").setMessage("IRC bleibt im Docker verbunden.")
            .setPositiveButton("Schließen", new DialogInterface.OnClickListener() {
                @Override
                public void onClick(DialogInterface d, int which) { finish(); }
            })
            .setNeutralButton("Adresse ändern", new DialogInterface.OnClickListener() {
                @Override
                public void onClick(DialogInterface d, int which) { askAddress(""); }
            })
            .setNegativeButton("Abbrechen", null));
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();        // sonst kann die Anmeldung beim Wegwischen verloren gehen
    }

    @Override
    protected void onDestroy() {
        if (open != null) open.dismiss();
        web.destroy();
        super.onDestroy();
    }
}
