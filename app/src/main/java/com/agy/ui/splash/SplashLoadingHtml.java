package com.agy.ui.splash;

import android.webkit.WebView;

/**
 * The authentic Antigravity loading dots (three 3px dots, 2px gap, vertical
 * bounce, 1.6s ease-in-out, delays 0/120/240ms). Colors are pre-resolved for
 * the current mode; no prefers-color-scheme media query (WebView would resolve
 * that from the system scheme and override an in-app choice).
 */
public final class SplashLoadingHtml {

    private SplashLoadingHtml() {
    }

    public static String getLoadingHtml(String foregroundColor, String backgroundColor) {
        return "<!DOCTYPE html>\n"
                + "<html>\n"
                + "<head>\n"
                + "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0, viewport-fit=cover\">\n"
                + "<style>\n"
                + "  :root {\n"
                + "    --bg: " + backgroundColor + ";\n"
                + "    --fg: " + foregroundColor + ";\n"
                + "  }\n"
                + "  html, body {\n"
                + "    margin: 0;\n"
                + "    padding: 0;\n"
                + "    height: 100%;\n"
                + "    width: 100%;\n"
                + "    background: #080b13;\n"
                + "    color: #ffffff;\n"
                + "    overflow: hidden;\n"
                + "    -webkit-user-select: none;\n"
                + "  }\n"
                + "  .gate-art {\n"
                + "    position: fixed;\n"
                + "    inset: 0;\n"
                + "    width: 100%;\n"
                + "    height: 100%;\n"
                + "    object-fit: cover;\n"
                + "    object-position: 50% 42%;\n"
                + "    display: block;\n"
                + "  }\n"
                + "  .gate-scrim {\n"
                + "    position: fixed;\n"
                + "    inset: 0;\n"
                + "    background: linear-gradient(180deg, rgba(8,11,19,0.12) 0%, rgba(8,11,19,0) 45%, rgba(8,11,19,0.42) 100%);\n"
                + "    pointer-events: none;\n"
                + "  }\n"
                + "  .gate-dots {\n"
                + "    position: fixed;\n"
                + "    left: 0;\n"
                + "    right: 0;\n"
                + "    bottom: max(52px, calc(env(safe-area-inset-bottom, 0px) + 40px));\n"
                + "    display: flex;\n"
                + "    align-items: center;\n"
                + "    justify-content: center;\n"
                + "    gap: 6px;\n"
                + "    opacity: 0.85;\n"
                + "  }\n"
                + "  @keyframes dot-bounce {\n"
                + "    0%, 100% { transform: translateY(0); opacity: 0.45; }\n"
                + "    25% { transform: translateY(-3px); opacity: 1; }\n"
                + "    50% { transform: translateY(0); opacity: 0.45; }\n"
                + "  }\n"
                + "  .animate-dot-bounce {\n"
                + "    display: inline-block;\n"
                + "    width: 4px;\n"
                + "    height: 4px;\n"
                + "    border-radius: 50%;\n"
                + "    background-color: #ffffff;\n"
                + "    box-shadow: 0 1px 8px rgba(0,0,0,0.45);\n"
                + "    animation: dot-bounce 1.4s ease-in-out infinite;\n"
                + "  }\n"
                + "</style>\n"
                + "</head>\n"
                + "<body>\n"
                + "  <img class=\"gate-art\" src=\"assets/suzume_gate.png\" alt=\"\" />\n"
                + "  <div class=\"gate-scrim\"></div>\n"
                + "  <div class=\"gate-dots\" aria-label=\"Loading\">\n"
                + "    <span class=\"animate-dot-bounce\" style=\"animation-delay:0ms;\"></span>\n"
                + "    <span class=\"animate-dot-bounce\" style=\"animation-delay:140ms;\"></span>\n"
                + "    <span class=\"animate-dot-bounce\" style=\"animation-delay:280ms;\"></span>\n"
                + "  </div>\n"
                + "</body>\n"
                + "</html>\n";
    }

    public static void load(WebView splashView, String foregroundColor, String backgroundColor) {
        if (splashView == null) {
            return;
        }
        try {
            splashView.getSettings().setAllowFileAccess(true);
        } catch (Throwable ignored) {
        }
        splashView.loadDataWithBaseURL("file:///android_asset/web/",
                getLoadingHtml(foregroundColor, backgroundColor),
                "text/html", "utf-8", null);
    }
}
